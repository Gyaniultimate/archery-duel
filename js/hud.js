import { LIMB_CONFIG, DAMAGE } from './config.js';

let bannerTimer = null;
let vignetteTimer = null;

export function updatePlayerHUD(combatState, weaponType = 'bow') {
  const title  = document.getElementById('player-hud-title');
  const hpText = document.getElementById('player-hp-text');
  const hpFill = document.getElementById('player-hp-fill');
  const list   = document.getElementById('player-limb-list');

  if (title) {
    const label = weaponType === 'sword' ? 'Sword' : (weaponType === 'shotgun' ? 'Shotgun' : 'Bow');
    title.textContent = `You (Team A • ${label})`;
  }

  const hp = Math.max(0, Math.ceil(combatState.hp));
  const pct = Math.max(0, Math.min(100, (combatState.hp / combatState.maxHp) * 100));

  if (hpText) {
    hpText.textContent = !combatState.alive
      ? 'DECAPITATED'
      : (hp <= 0 ? '0 HP (ALIVE!)' : `${hp} / ${combatState.maxHp} HP`);
  }
  if (hpFill) hpFill.style.width = `${pct}%`;

  if (list) {
    list.innerHTML = LIMB_CONFIG.map(cfg => {
      const st = combatState.limbs[cfg.id] || { hits: 0, severed: false };
      const maxHits = cfg.hitsToSever ?? DAMAGE.DEFAULT_HITS_TO_SEVER;
      const rowClass = cfg.id === 'head' ? 'limb-row head-row' : 'limb-row';
      const label = cfg.id === 'head' ? `${cfg.label} (Fatal)` : cfg.label;

      if (st.severed) {
        return `<div class="${rowClass}"><span>${label}</span><span class="severed-tag">CHOPPED</span></div>`;
      }
      let pips = '';
      for (let i = 0; i < maxHits; i++) {
        pips += `<div class="pip ${i < st.hits ? 'damaged' : ''}"></div>`;
      }
      return `<div class="${rowClass}"><span>${label}</span><div class="pips">${pips}</div></div>`;
    }).join('');
  }
}

export function updateTeamRosterHUD(allFighters) {
  const teamA = allFighters.filter(f => f.team === 'A');
  const teamB = allFighters.filter(f => f.team === 'B');

  const aliveA = teamA.filter(f => f.combatState.alive).length;
  const aliveB = teamB.filter(f => f.combatState.alive).length;

  const elA = document.getElementById('team-a-alive');
  const elB = document.getElementById('team-b-alive');
  if (elA) elA.textContent = String(aliveA);
  if (elB) elB.textContent = String(aliveB);

  const badge = document.getElementById('match-result-badge');
  if (badge) {
    badge.classList.remove('victory-a', 'victory-b');
    if (teamB.length > 0 && aliveB === 0 && aliveA > 0) {
      badge.textContent = 'TEAM A VICTORY! (LIVE)';
      badge.classList.add('victory-a');
    } else if (teamA.length > 0 && aliveA === 0 && aliveB > 0) {
      badge.textContent = 'TEAM B VICTORY! (LIVE)';
      badge.classList.add('victory-b');
    } else if (teamA.length > 0 && aliveA === 0 && aliveB === 0) {
      badge.textContent = 'MUTUAL ANNIHILATION';
    } else {
      badge.textContent = '5v5 LIVE BATTLE';
    }
  }

  const aliveScoutsB = teamB.filter(f => !f.isCommander && f.combatState.alive).length;

  const renderList = (fighters) => fighters.map(f => {
    const icon = f.weaponType === 'sword'
      ? '&#9876;&#65039;'
      : (f.weaponType === 'shotgun' ? '&#128165;' : '&#127993;');
    const crown = f.isCommander ? '<span title="Enemy Commander (Highest HP)">&#128081;</span>' : '';
    const headState = f.combatState.limbs.head;
    const isDead = !f.combatState.alive;
    const hpNum = Math.max(0, Math.ceil(f.combatState.hp));
    let hpLabel = '';
    if (f.isCommander && !isDead) {
      const shieldTag = aliveScoutsB > 0 ? '&#128737;' : '';
      hpLabel = `<span style="color:#ffd54f;font-size:10px;font-weight:700;" title="${aliveScoutsB > 0 ? 'Protected while Scouts live' : 'Vulnerable!'}">${hpNum}HP${shieldTag}</span>`;
    }
    let statusHtml = '';
    if (isDead) {
      statusHtml = '<span class="severed-tag">DEAD</span>';
    } else {
      let pips = '';
      for (let i = 0; i < DAMAGE.HEAD_HITS_TO_SEVER; i++) {
        pips += `<div class="mini-pip ${i < headState.hits ? 'damaged' : ''}"></div>`;
      }
      statusHtml = `${hpLabel}<div class="roster-head-pips" title="Head Hits (${headState.hits}/4)">${pips}</div>`;
    }
    return `
      <div class="roster-row ${isDead ? 'dead' : ''}">
        <span class="roster-name">${crown}<span>${icon}</span><span>${f.name}</span></span>
        <div class="roster-right">${statusHtml}</div>
      </div>
    `;
  }).join('');

  const listA = document.getElementById('roster-team-a');
  const listB = document.getElementById('roster-team-b');
  if (listA) listA.innerHTML = renderList(teamA);
  if (listB) listB.innerHTML = renderList(teamB);
}

export function updateControlsHelp(weaponType) {
  const controls = document.getElementById('controls-help');
  if (!controls) return;
  const actions = {
    bow: ['Draw Bow', 'Fire'],
    sword: ['Block &amp; Aim', 'Slash'],
    shotgun: ['Shoulder Aim', 'Blast']
  };
  const [aim, attack] = actions[weaponType] || actions.bow;
  controls.innerHTML = `
    <kbd>W A S D</kbd> + <kbd>Shift</kbd> — Walk / Run &amp; Lead Squad<br>
    <kbd>Mouse</kbd> — Move Camera &amp; Crosshair<br>
    <kbd>Right-Click (Hold)</kbd> — ${aim} &nbsp;|&nbsp; <kbd>Left-Click</kbd> — ${attack}<br>
    <kbd>Ctrl</kbd> — Cycle Weapon &nbsp;|&nbsp; <kbd>C (Hold)</kbd> — Crouch<br>
    <kbd>Space</kbd> — Jump &nbsp;|&nbsp; <kbd>V</kbd> — Rig Debug &nbsp;|&nbsp; <kbd>R</kbd> — Restart
  `;
}

export function showStartMenu() {
  const el = document.getElementById('start-menu');
  if (el) el.classList.remove('hidden');
}

export function hideStartMenu() {
  const el = document.getElementById('start-menu');
  if (el) el.classList.add('hidden');
}

export function showEventBanner(text) {
  const el = document.getElementById('event-banner');
  if (!el) return;
  el.textContent = text;
  el.style.opacity = '1';
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => { el.style.opacity = '0'; }, 2000);
}

export function flashDamageVignette(strong = false) {
  const el = document.getElementById('damage-vignette');
  if (!el) return;
  el.style.opacity = strong ? '0.95' : '0.6';
  clearTimeout(vignetteTimer);
  vignetteTimer = setTimeout(() => { el.style.opacity = '0'; }, strong ? 420 : 220);
}

export function flashCrosshairHit() {
  const ch = document.getElementById('crosshair');
  if (!ch) return;
  ch.classList.add('hit');
  setTimeout(() => ch.classList.remove('hit'), 160);
}

export function setStatusText(text) {
  const el = document.getElementById('status');
  if (el) el.textContent = text;
}

export function setAssetFileStatus(text) {
  const el = document.getElementById('asset-file-status');
  if (el) el.textContent = text;
}
