/**
 * Manages the Start Menu drag-and-drop weapon loadout boards for:
 * - Team A: You (Commander) + 4 Subordinates
 * - Team B: Enemy Commander (220 HP) + 4 Scouts (default 'random' unless dragged)
 *
 * Mouse players can drag weapons. Touch and keyboard players can select a weapon
 * and then a fighter. Fighter slots also cycle when the armory selection is empty.
 */
export class TeamSetupUI {
  constructor() {
    this.teamA = [
      { id: 'A0', name: 'You (Commander)', role: 'Player Controlled', weapon: 'bow' },
      { id: 'A1', name: 'Ally 1',          role: 'Subordinate',       weapon: 'sword' },
      { id: 'A2', name: 'Ally 2',          role: 'Subordinate',       weapon: 'bow' },
      { id: 'A3', name: 'Ally 3',          role: 'Subordinate',       weapon: 'sword' },
      { id: 'A4', name: 'Ally 4',          role: 'Subordinate',       weapon: 'bow' }
    ];

    this.teamB = [
      { id: 'B0', name: 'Enemy Commander', role: 'Commander • 220 HP (Protected by Scouts)', weapon: 'random', isCommander: true },
      { id: 'B1', name: 'Scout 1',         role: 'Scout • 100 HP',                          weapon: 'random', isCommander: false },
      { id: 'B2', name: 'Scout 2',         role: 'Scout • 100 HP',                          weapon: 'random', isCommander: false },
      { id: 'B3', name: 'Scout 3',         role: 'Scout • 100 HP',                          weapon: 'random', isCommander: false },
      { id: 'B4', name: 'Scout 4',         role: 'Scout • 100 HP',                          weapon: 'random', isCommander: false }
    ];

    this.activeDragWeapon = null;
    this.selectedWeapon = null;
    this.armoryTokens = Array.from(document.querySelectorAll('.weapon-token'));
    this.dragGhostEl = null;
    this.hoveredSlotEl = null;

    this._bindArmoryTokens();
    this._bindQuickButtons();
    this.render();
  }

  _weaponLabel(weapon) {
    if (weapon === 'bow') return '&#127993; BOW';
    if (weapon === 'sword') return '&#9876;&#65039; SWORD';
    if (weapon === 'shotgun') return '&#128165; SHOTGUN';
    return '&#127922; AUTO RANDOM';
  }

  _findSlotByKey(teamKey, slotId) {
    const list = teamKey === 'A' ? this.teamA : this.teamB;
    return list.find(s => s.id === slotId) || null;
  }

  _selectWeapon(weapon) {
    this.selectedWeapon = weapon;
    for (const token of this.armoryTokens) {
      token.setAttribute('aria-pressed', String(token.dataset.weapon === weapon));
    }
  }

  _bindArmoryTokens() {
    const startPointerDrag = (weapon, startEvent) => {
      startEvent.preventDefault();
      this.activeDragWeapon = weapon;

      // Create floating ghost pill under cursor
      const ghost = document.createElement('div');
      ghost.className = `drag-ghost badge-${weapon}`;
      ghost.innerHTML = this._weaponLabel(weapon);
      ghost.style.left = `${startEvent.clientX}px`;
      ghost.style.top  = `${startEvent.clientY}px`;
      document.body.appendChild(ghost);
      this.dragGhostEl = ghost;
      document.body.classList.add('dragging-weapon');

      const onMove = (ev) => {
        if (ev.pointerId !== startEvent.pointerId || !this.dragGhostEl) return;
        this.dragGhostEl.style.left = `${ev.clientX}px`;
        this.dragGhostEl.style.top  = `${ev.clientY}px`;

        const under = document.elementFromPoint(ev.clientX, ev.clientY);
        const slotEl = under ? under.closest('.fighter-slot') : null;

        if (this.hoveredSlotEl && this.hoveredSlotEl !== slotEl) {
          this.hoveredSlotEl.classList.remove('drag-over');
        }
        this.hoveredSlotEl = slotEl;
        if (slotEl) slotEl.classList.add('drag-over');
      };

      const onUp = (ev) => {
        if (ev.pointerId !== startEvent.pointerId) return;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);

        if (this.dragGhostEl) {
          this.dragGhostEl.remove();
          this.dragGhostEl = null;
        }
        document.body.classList.remove('dragging-weapon');

        const under = ev.type === 'pointerup' ? document.elementFromPoint(ev.clientX, ev.clientY) : null;
        const slotEl = under ? under.closest('.fighter-slot') : null;
        if (this.hoveredSlotEl) {
          this.hoveredSlotEl.classList.remove('drag-over');
          this.hoveredSlotEl = null;
        }

        if (slotEl && this.activeDragWeapon) {
          const slot = this._findSlotByKey(slotEl.dataset.team, slotEl.dataset.slotId);
          if (slot) {
            slot.weapon = this.activeDragWeapon;
            this.render();
          }
        }
        this.activeDragWeapon = null;
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    };

    this.armoryTokens.forEach(token => {
      const weapon = token.dataset.weapon;
      token.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        startPointerDrag(weapon, e);
      });
      token.addEventListener('click', () => this._selectWeapon(this.selectedWeapon === weapon ? null : weapon));
    });
  }

  _bindQuickButtons() {
    document.getElementById('team-a-all-bow')?.addEventListener('click', () => {
      this.teamA.forEach(s => { s.weapon = 'bow'; });
      this.render();
    });
    document.getElementById('team-a-all-sword')?.addEventListener('click', () => {
      this.teamA.forEach(s => { s.weapon = 'sword'; });
      this.render();
    });
    document.getElementById('team-a-all-shotgun')?.addEventListener('click', () => {
      this.teamA.forEach(s => { s.weapon = 'shotgun'; });
      this.render();
    });
    document.getElementById('team-b-reset-random')?.addEventListener('click', () => {
      this.teamB.forEach(s => { s.weapon = 'random'; });
      this.render();
    });
    document.getElementById('team-b-all-bow')?.addEventListener('click', () => {
      this.teamB.forEach(s => { s.weapon = 'bow'; });
      this.render();
    });
    document.getElementById('team-b-all-sword')?.addEventListener('click', () => {
      this.teamB.forEach(s => { s.weapon = 'sword'; });
      this.render();
    });
  }

  _renderBadge(weapon) {
    if (weapon === 'bow') {
      return '<span class="slot-badge badge-bow">&#127993; BOW</span>';
    }
    if (weapon === 'sword') {
      return '<span class="slot-badge badge-sword">&#9876;&#65039; SWORD</span>';
    }
    if (weapon === 'shotgun') {
      return '<span class="slot-badge badge-shotgun">&#128165; SHOTGUN</span>';
    }
    return '<span class="slot-badge badge-random">&#127922; AUTO RANDOM</span>';
  }

  _renderSlotList(containerId, teamKey, slots, allowRandom) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = '';

    for (const slot of slots) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'fighter-slot';
      el.dataset.team = teamKey;
      el.dataset.slotId = slot.id;
      el.innerHTML = `
        <div class="slot-identity">
          <span class="slot-name">${slot.name}</span>
          <span class="slot-role">${slot.role}</span>
        </div>
        ${this._renderBadge(slot.weapon)}
      `;

      el.addEventListener('click', () => {
        if (this.selectedWeapon) {
          slot.weapon = this.selectedWeapon;
        } else {
          const order = allowRandom ? ['random', 'bow', 'sword', 'shotgun'] : ['bow', 'sword', 'shotgun'];
          slot.weapon = order[(order.indexOf(slot.weapon) + 1) % order.length];
        }
        this.render();
        container.querySelector(`[data-slot-id="${slot.id}"]`)?.focus({ preventScroll: true });
      });

      container.appendChild(el);
    }
  }

  render() {
    this._selectWeapon(null);
    this._renderSlotList('team-a-slots', 'A', this.teamA, false);
    this._renderSlotList('team-b-slots', 'B', this.teamB, true);
  }

  /**
   * Resolves final weapon assignments for battle start.
   * Any Team B slot still set to 'random' gets randomized to 'bow' or 'sword'.
   */
  resolveBattleLoadouts() {
    const resolve = (w) => (w === 'bow' || w === 'sword' || w === 'shotgun')
      ? w
      : (Math.random() < 0.5 ? 'bow' : 'sword');
    return {
      teamA: this.teamA.map(s => ({ ...s, weapon: resolve(s.weapon) })),
      teamB: this.teamB.map(s => ({ ...s, weapon: resolve(s.weapon) }))
    };
  }
}
