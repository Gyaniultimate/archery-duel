const SHOTGUN_MP3_URL = './assets/audio/shotgun.mp3';

export class VictimAudioSystem {
  constructor() {
    this.ctx = null;
    this.lastSpeakTime = 0;
    this.lastTwangTime = 0;
    this.lastSwingTime = 0;
    this.lastShotgunTime = 0;
    this.hideTimer = null;
    this.hitCallouts = ['imbecile', 'dog'];

    // Preloaded shotgun MP3 (contains pump-action reload + shotgun blast)
    this._shotgunArrayBuf = null;
    this._shotgunBuffer = null;
    this._shotgunDecoding = false;
    this._shotgunSegments = null;
    this._preloadShotgunAudio();

    if (typeof window !== 'undefined') {
      const unlock = () => {
        this.ensureContext();
        window.removeEventListener('pointerdown', unlock);
        window.removeEventListener('keydown', unlock);
      };
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock, { passive: true });
    }
  }

  _preloadShotgunAudio() {
    fetch(SHOTGUN_MP3_URL)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((buf) => {
        if (!buf) return;
        this._shotgunArrayBuf = buf;
        if (this.ctx) this._decodeShotgunBuffer();
      })
      .catch(() => {});
  }

  _decodeShotgunBuffer() {
    if (!this.ctx || !this._shotgunArrayBuf || this._shotgunBuffer || this._shotgunDecoding) return;
    this._shotgunDecoding = true;
    // Slice so decodeAudioData doesn't detach our cached ArrayBuffer
    this.ctx.decodeAudioData(this._shotgunArrayBuf.slice(0))
      .then((decoded) => {
        this._shotgunBuffer = decoded;
        this._shotgunSegments = this._analyzeShotgunBuffer(decoded);
      })
      .catch(() => {
        this._shotgunDecoding = false;
      });
  }

  /**
   * Automatically locates the exact pump-action reload ("chk-chk") and shotgun blast
   * timestamps inside shotgun.mp3 so shooting fires the blast with 0ms latency and
   * plays the pump-action reload right after in sync with the rack animation.
   */
  _analyzeShotgunBuffer(buffer) {
    const sr = buffer.sampleRate;
    const ch0 = buffer.getChannelData(0);
    const len = ch0.length;

    let maxAbs = 0;
    let peakIdx = 0;
    for (let i = 0; i < len; i++) {
      const a = Math.abs(ch0[i]);
      if (a > maxAbs) {
        maxAbs = a;
        peakIdx = i;
      }
    }

    if (maxAbs < 1e-4) {
      return { reloadStart: 0, reloadDur: 0.6, blastStart: 0.7, blastDur: Math.max(0.5, buffer.duration - 0.7) };
    }

    // Walk backward from the loudest blast peak using 4ms RMS windows to find the exact blast onset
    const win = Math.max(1, Math.floor(sr * 0.004));
    const blastThresh = maxAbs * 0.14;
    let blastStartIdx = peakIdx;
    for (let i = peakIdx; i >= win; i -= win) {
      let peakInWin = 0;
      for (let j = i - win; j < i; j++) {
        const a = Math.abs(ch0[j]);
        if (a > peakInWin) peakInWin = a;
      }
      if (peakInWin < blastThresh) {
        blastStartIdx = i;
        break;
      }
    }
    const blastStart = Math.max(0, (blastStartIdx / sr) - 0.008);
    const blastDur = Math.max(0.35, buffer.duration - blastStart);

    // Find reload ("chk-chk") sound before the blast
    let reloadStartIdx = 0;
    const reloadThresh = maxAbs * 0.015;
    for (let i = 0; i < blastStartIdx; i++) {
      if (Math.abs(ch0[i]) >= reloadThresh) {
        reloadStartIdx = Math.max(0, i - Math.floor(sr * 0.006));
        break;
      }
    }
    let reloadEndIdx = Math.max(reloadStartIdx, blastStartIdx - Math.floor(sr * 0.035));
    for (let i = reloadEndIdx; i > reloadStartIdx; i--) {
      if (Math.abs(ch0[i]) >= reloadThresh) {
        reloadEndIdx = Math.min(blastStartIdx - Math.floor(sr * 0.015), i + Math.floor(sr * 0.025));
        break;
      }
    }

    const reloadStart = reloadStartIdx / sr;
    const reloadDur = Math.max(0, (reloadEndIdx - reloadStartIdx) / sr);
    return { reloadStart, reloadDur, blastStart, blastDur };
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return false;
      try {
        this.ctx = new AudioContext();
      } catch {
        return false;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this._shotgunBuffer && this._shotgunArrayBuf) {
      this._decodeShotgunBuffer();
    }
    return true;
  }

  playBowTwang(isAI = false) {
    const nowMs = performance.now();
    if (isAI && nowMs - this.lastTwangTime < 110) return;
    this.lastTwangTime = nowMs;

    if (!this.ensureContext()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    const baseFreq = isAI ? 165 : 210;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.45, now + 0.16);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isAI ? 0.08 : 0.16, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  playShotgunReload(isAI = false, delaySec = 0) {
    if (!this.ensureContext()) return;
    if (!this._shotgunBuffer || !this._shotgunSegments) return;
    const { reloadStart, reloadDur } = this._shotgunSegments;
    if (reloadDur < 0.05) return;

    const now = this.ctx.currentTime + Math.max(0, delaySec);
    const src = this.ctx.createBufferSource();
    src.buffer = this._shotgunBuffer;
    src.playbackRate.value = isAI ? (0.96 + Math.random() * 0.08) : 1.0;

    const gain = this.ctx.createGain();
    const vol = isAI ? 0.24 : 0.72;
    const fadeOut = Math.min(0.035, reloadDur * 0.2);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.012);
    gain.gain.setValueAtTime(vol, now + Math.max(0.02, reloadDur - fadeOut));
    gain.gain.linearRampToValueAtTime(0.001, now + reloadDur);

    src.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now, reloadStart, reloadDur);
  }

  playShotgunBlast(isAI = false) {
    const nowMs = performance.now();
    if (isAI && nowMs - this.lastShotgunTime < 140) return;
    this.lastShotgunTime = nowMs;

    if (!this.ensureContext()) return;
    const now = this.ctx.currentTime;

    // Primary path: play the real uploaded shotgun.mp3 (instant blast + synced pump-action reload!)
    if (this._shotgunBuffer && this._shotgunSegments) {
      const { blastStart, blastDur, reloadDur } = this._shotgunSegments;

      const blastSrc = this.ctx.createBufferSource();
      blastSrc.buffer = this._shotgunBuffer;
      blastSrc.playbackRate.value = isAI ? (0.95 + Math.random() * 0.1) : 1.0;

      const blastGain = this.ctx.createGain();
      const vol = isAI ? 0.36 : 0.92;
      blastGain.gain.setValueAtTime(vol, now);

      blastSrc.connect(blastGain);
      blastGain.connect(this.ctx.destination);
      blastSrc.start(now, blastStart, blastDur);

      // Schedule the pump-action reload ("chk-chk") right after the blast to match the rack animation
      if (reloadDur >= 0.05) {
        this.playShotgunReload(isAI, 0.20);
      }
      return;
    }

    // Fallback synthesized blast if MP3 is still decoding on very first click
    const vol = isAI ? 0.22 : 0.42;

    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(145, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 0.26);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(vol, now + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    sub.connect(subGain);
    subGain.connect(this.ctx.destination);
    sub.start(now);
    sub.stop(now + 0.3);

    const dur = 0.28;
    const bufferSize = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufferSize, 1.9);
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2600, now);
    filter.frequency.exponentialRampToValueAtTime(340, now + dur);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(vol * 0.95, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.ctx.destination);
    noise.start(now);
  }

  playSwordSwing(isAI = false) {
    const nowMs = performance.now();
    if (isAI && nowMs - this.lastSwingTime < 120) return;
    this.lastSwingTime = nowMs;

    if (!this.ensureContext()) return;
    const now = this.ctx.currentTime;
    const bufferSize = Math.floor(this.ctx.sampleRate * 0.18);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((i / bufferSize) * Math.PI);
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(isAI ? 650 : 880, now);
    filter.frequency.exponentialRampToValueAtTime(280, now + 0.17);
    filter.Q.setValueAtTime(1.8, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isAI ? 0.11 : 0.24, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(now);
  }

  playSwordBlock() {
    if (!this.ensureContext()) return;
    const now = this.ctx.currentTime;
    const freqs = [980, 1480, 2120];
    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.92, now + 0.28);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.3);
    }
  }

  playPlayerImpact(isSevere = false) {
    if (!this.ensureContext()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(isSevere ? 130 : 170, now);
    osc.frequency.exponentialRampToValueAtTime(45, now + (isSevere ? 0.35 : 0.18));

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isSevere ? 0.32 : 0.22, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isSevere ? 0.38 : 0.2));

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.4);
  }

  /**
   * Deep male vocal impact grunt.
   */
  playEnemyGrunt(isSevere = false) {
    if (!this.ensureContext()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(isSevere ? 175 : 145, now);
    osc.frequency.exponentialRampToValueAtTime(isSevere ? 78 : 92, now + (isSevere ? 0.42 : 0.22));

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420, now);
    filter.Q.setValueAtTime(2.6, now);

    const dur = isSevere ? 0.44 : 0.24;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isSevere ? 0.24 : 0.16, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.04);
  }

  _pickMaleVoice() {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    const femaleRe = /female|zira|samantha|victoria|aria|jenny|hazel|susan|eva|catherine|heera|kalpana/i;
    const maleRe = /\b(david|mark|george|daniel|james|alex|fred|paul|richard|guy|ryan|christopher|eric|andrew|brian|ravi|hemant|male)\b/i;

    const explicitMale = voices.find(v => maleRe.test(v.name) && !femaleRe.test(v.name));
    if (explicitMale) return explicitMale;

    const nonFemaleEn = voices.find(v => /^en/i.test(v.lang) && !femaleRe.test(v.name));
    if (nonFemaleEn) return nonFemaleEn;

    return voices.find(v => !femaleRe.test(v.name)) || null;
  }

  /**
   * High-priority battle callout spoken by the male Enemy Commander.
   */
  speakCommanderLine(line, speaker = 'Enemy Commander') {
    const bubble = document.getElementById('dialogue-bubble');
    if (bubble) {
      bubble.innerHTML = `<strong style="color:#ffd54f;font-style:normal;margin-right:6px;">${speaker}:</strong>"${line}"`;
      bubble.style.borderLeftColor = '#ffd54f';
      bubble.style.opacity = '1';
      clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => {
        bubble.style.opacity = '0';
      }, 4200);
    }

    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(line);
      const maleVoice = this._pickMaleVoice();
      if (maleVoice) utter.voice = maleVoice;
      utter.pitch = 0.78; // Deep authoritative male commander tone
      utter.rate  = 0.96;
      utter.volume = 1.0;
      window.speechSynthesis.speak(utter);
      this.lastSpeakTime = performance.now();
    }
  }

  /**
   * Male enemy hit reaction — shouts "imbecile" or "dog" when struck.
   */
  triggerHitReaction({ isSevere = false, speaker = 'Enemy' } = {}) {
    this.playEnemyGrunt(isSevere);

    const line = this.hitCallouts[Math.floor(Math.random() * this.hitCallouts.length)];
    const nowMs = performance.now();

    const bubble = document.getElementById('dialogue-bubble');
    if (bubble && nowMs - this.lastSpeakTime > 2400) {
      bubble.style.borderLeftColor = '#ff5252';
      bubble.innerHTML = `<strong style="color:#ff8a80;font-style:normal;margin-right:6px;">${speaker}:</strong>"${line}!"`;
      bubble.style.opacity = '1';
      clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => {
        bubble.style.opacity = '0';
      }, 2200);
    }

    if ('speechSynthesis' in window && nowMs - this.lastSpeakTime > 1700) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(line);
      const maleVoice = this._pickMaleVoice();
      if (maleVoice) utter.voice = maleVoice;
      utter.pitch = 0.84; // Gritty male soldier tone
      utter.rate  = 1.06;
      utter.volume = 1.0;
      window.speechSynthesis.speak(utter);
      this.lastSpeakTime = nowMs;
    }
  }
}
