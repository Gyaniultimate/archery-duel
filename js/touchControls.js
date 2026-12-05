const weaponLabels = {
  bow: { aim: 'Draw', attack: 'Fire' },
  sword: { aim: 'Block', attack: 'Slash' },
  shotgun: { aim: 'Aim', attack: 'Blast' }
};

function trackTouch(element, canStart, { start, move, end }) {
  let pointer = null;

  function release() {
    if (pointer === null) return;
    const id = pointer;
    pointer = null;
    if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
    end?.();
  }

  element.addEventListener('pointerdown', (event) => {
    if (pointer !== null || event.pointerType === 'mouse' || !canStart()) return;
    event.preventDefault();
    pointer = event.pointerId;
    element.setPointerCapture(pointer);
    start(event);
  });
  element.addEventListener('pointermove', (event) => {
    if (event.pointerId === pointer) move(event);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    element.addEventListener(type, (event) => {
      if (event.pointerId === pointer) release();
    });
  }
  return release;
}

export class TouchControls {
  constructor(player, canvas, onModeChanged) {
    this.player = player;
    this.overlay = document.getElementById('touch-controls');
    this.stick = this.overlay.querySelector('.touch-stick');
    this.stats = document.getElementById('touch-hud-btn');
    this.portrait = window.matchMedia('(orientation: portrait)');
    this.rotatePrompt = document.getElementById('rotate-to-play');
    const landscapeButton = document.getElementById('landscape-btn');
    landscapeButton.hidden = typeof screen.orientation?.lock !== 'function';
    landscapeButton.addEventListener('click', () => this.requestLandscape());
    this.buttons = Object.fromEntries(
      Array.from(this.overlay.querySelectorAll('[data-touch-action]'), (button) => [button.dataset.touchAction, button])
    );
    this.actionLabels = {
      aim: this.buttons.aim.querySelector('[data-action-label]'),
      attack: this.buttons.attack.querySelector('[data-action-label]')
    };
    this.playing = false;
    this.isTouch = null;
    this.onModeChanged = onModeChanged;

    const canPlay = () => this.isTouch && this.playing && !this.requiresLandscape;
    this.releaseMove = trackTouch(this.stick, () => canPlay() && this.player.combatState.alive, {
      start: (event) => {
        this.stick.classList.add('is-held');
        this.updateStick(event);
      },
      move: (event) => this.updateStick(event),
      end: () => this.centerStick()
    });

    let lastX;
    let lastY;
    this.releaseLook = trackTouch(canvas, canPlay, {
      start: (event) => {
        lastX = event.clientX;
        lastY = event.clientY;
      },
      move: (event) => {
        player.lookBy(event.clientX - lastX, event.clientY - lastY);
        lastX = event.clientX;
        lastY = event.clientY;
      }
    });

    for (const [action, button] of Object.entries(this.buttons)) {
      button.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'mouse') return;
        event.preventDefault();
        this.activate(action);
      });
      button.addEventListener('click', (event) => {
        if (event.detail === 0) this.activate(action);
      });
    }
    this.stats.addEventListener('click', () => {
      this.setStats(this.stats.getAttribute('aria-expanded') !== 'true');
    });

    const coarse = window.matchMedia('(pointer: coarse)');
    coarse.addEventListener('change', (event) => this.setMode(event.matches));
    window.addEventListener('pointerdown', (event) => {
      this.setMode(event.pointerType === 'touch' || event.pointerType === 'pen');
    }, { capture: true });
    window.addEventListener('blur', () => this.reset());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.reset();
    });
    this.portrait.addEventListener('change', () => {
      this.reset();
      this.updateVisibility();
    });
    this.setMode(coarse.matches);
  }

  get requiresLandscape() {
    return this.isTouch && this.portrait.matches;
  }

  updateVisibility() {
    const blocked = this.requiresLandscape;
    this.rotatePrompt.hidden = !blocked;
    document.body.classList.toggle('landscape-required', blocked);
    this.overlay.hidden = !this.playing || !this.isTouch || blocked;
  }

  async requestLandscape() {
    const orientation = screen.orientation;
    if (!this.isTouch || typeof orientation?.lock !== 'function') return;
    let enteredFullscreen = false;
    try {
      if (!document.fullscreenElement && document.fullscreenEnabled) {
        await document.documentElement.requestFullscreen();
        enteredFullscreen = true;
      }
      await orientation.lock('landscape');
    } catch {
      if (enteredFullscreen && this.requiresLandscape && document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }
    }
  }

  setMode(isTouch) {
    if (this.isTouch === isTouch) return;
    this.reset();
    this.isTouch = isTouch;
    this.player.setTouchMode(isTouch);
    document.body.classList.toggle('touch-mode', isTouch);
    this.updateVisibility();
    if (!isTouch) this.setStats(false);
    this.onModeChanged(isTouch);
  }

  setPlaying(playing) {
    this.reset();
    this.setStats(false);
    this.playing = playing;
    this.updateVisibility();
    this.refresh();
  }

  setStats(open) {
    document.body.classList.toggle('touch-stats-open', open);
    this.stats.setAttribute('aria-expanded', String(open));
  }

  updateStick(event) {
    const rect = this.stick.getBoundingClientRect();
    const radius = rect.width * 0.34;
    const x = (event.clientX - rect.left - rect.width / 2) / radius;
    const y = (event.clientY - rect.top - rect.height / 2) / radius;
    const length = Math.hypot(x, y);
    const visualScale = radius / Math.max(1, length);
    this.stick.style.setProperty('--stick-x', `${x * visualScale}px`);
    this.stick.style.setProperty('--stick-y', `${y * visualScale}px`);
    const strength = Math.max(0, (Math.min(length, 1) - 0.14) / 0.86);
    if (strength === 0) this.player.setTouchMovement(0, 0);
    else this.player.setTouchMovement(x * strength / length, y * strength / length);
  }

  centerStick() {
    this.stick.classList.remove('is-held');
    this.stick.style.removeProperty('--stick-x');
    this.stick.style.removeProperty('--stick-y');
    this.player.setTouchMovement(0, 0);
  }

  activate(action) {
    if (!this.isTouch || !this.playing || this.requiresLandscape || !this.player.combatState.alive) return;
    const { player } = this;
    if (action === 'aim') {
      if (player.isAiming) player.stopAiming();
      else player.startAiming();
    } else if (action === 'attack') {
      player.attack();
    } else if (action === 'weapon') {
      player.cycleWeapon();
    } else if (action === 'jump') {
      if (player.touchStance === 'crouch') player.toggleTouchStance('crouch');
      player.requestJump();
    } else {
      player.toggleTouchStance(action);
    }
    this.refresh();
  }

  refresh() {
    const { player, buttons } = this;
    const { alive, limbs } = player.combatState;
    const lostLegs = Number(limbs.legL.severed) + Number(limbs.legR.severed);
    const canFight = player.hasWeapon();

    for (const action of ['aim', 'attack']) {
      this.actionLabels[action].textContent = weaponLabels[player.weaponType][action];
      buttons[action].disabled = !canFight;
    }
    buttons.weapon.disabled = !canFight;
    buttons.run.disabled = !alive || lostLegs > 0;
    buttons.crouch.disabled = buttons.jump.disabled = !alive || lostLegs === 2;
    if (!alive) {
      this.releaseMove();
      player.resetTouchInput();
    } else if (player.touchStance && buttons[player.touchStance].disabled) {
      player.toggleTouchStance(player.touchStance);
    }
    buttons.aim.setAttribute('aria-pressed', String(this.isTouch && player.isAiming));
    buttons.run.setAttribute('aria-pressed', String(player.touchStance === 'run'));
    buttons.crouch.setAttribute('aria-pressed', String(player.touchStance === 'crouch'));
  }

  reset() {
    this.releaseMove();
    this.releaseLook();
    this.player.resetTouchInput();
    this.refresh();
  }
}
