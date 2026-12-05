import * as THREE from 'three';
import {
  CROUCH_DROP, CROUCH_SPEED_MULTIPLIER, SWORD_CONFIG, SHOTGUN_CONFIG, TEAM_COLORS, WEAPON_CYCLE
} from './config.js?v=12';
import {
  buildRigInstance,
  attachHitboxesToRig,
  attachTeamMarker,
  setJointPose,
  setLegPose
} from './rig.js?v=12';
import {
  createBowSystem,
  createArrowMesh,
  createSwordSystem,
  createShotgunSystem,
  updateBowString3D,
  updateShotgunFlash
} from './weapons.js?v=12';
import { WeaponRigController } from './weaponRigController.js?v=12';
import { createCombatantState } from './combat.js?v=12';
import { updatePlayerHUD, showEventBanner } from './hud.js?v=12';
import { MobileAimAssist } from './mobileAimAssist.js?v=16';

export class PlayerController {
  constructor({
    scene,
    camera,
    combat,
    audio,
    environment,
    getOpponents,
    isMatchActive,
    onRestartRequested,
    onToggleDebug,
    onWeaponChanged
  }) {
    this.id = 'A0';
    this.name = 'You';
    this.team = 'A';
    this.isPlayer = true;

    this.scene = scene;
    this.camera = camera;
    this.combat = combat;
    this.audio = audio;
    this.environment = environment;
    this.getOpponents = getOpponents;
    this.isMatchActive = isMatchActive;
    this.onRestartRequested = onRestartRequested;
    this.onToggleDebug = onToggleDebug;
    this.onWeaponChanged = onWeaponChanged;

    this.rig = null;
    this.weaponController = null;
    this.hitboxes = [];
    this.combatState = createCombatantState();
    this.weaponType = 'bow';

    const palette = TEAM_COLORS.A;
    this.bowSys = createBowSystem(scene, palette.bowStave);
    this.nockedArrow = createArrowMesh(0xd32f2f);
    scene.add(this.nockedArrow);
    this.swordSys = createSwordSystem(scene, palette.bladeTint, palette.guardColor);
    this.shotgunSys = createShotgunSystem(scene, palette.accent);

    this.keys = {};
    this.usesTouchInput = false;
    this.touchMove = new THREE.Vector2();
    this.mobileAimAssist = new MobileAimAssist();
    this.touchStance = null;
    this.touchJumpRequested = false;
    this.isAiming = false;
    this.crouchBlend = 0;
    this.bowDrawAmount = 0;
    this.camYaw = 0;
    this.camPitch = 0.08;

    // Sword state
    this.swingTimer = 0;
    this.swingCooldown = 0;
    this.swingCombo = 0;
    this.swingHasHit = false;

    // Shotgun state
    this.shotgunCooldown = 0;
    this.shotgunFlashTimer = 0;
    this.shotgunCameraKick = 0;

    this.crosshairEl = document.getElementById('crosshair');
    this.aimNDC = new THREE.Vector2(0, 0);
    this.viewportWidth = window.innerWidth;
    this.viewportHeight = window.innerHeight;
    this.crosshairX = this.viewportWidth * 0.5;
    this.crosshairY = this.viewportHeight * 0.5;
    this.lastMouseX = null;
    this.lastMouseY = null;

    this.pos = new THREE.Vector3(0, 0, 6.4);
    this.velY = 0;
    this.isGrounded = true;
    this.facingAngle = Math.PI;
    this.gaitPhase = 0;
    this.gaitBlend = 0;

    this._bindEvents();
  }

  _bindEvents() {
    window.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;
      if (e.code === 'ControlLeft' || e.code === 'ControlRight') {
        if (!e.repeat && this.isMatchActive() && document.getElementById('start-menu')?.classList.contains('hidden')) {
          this.cycleWeapon();
        }
      }
      if (e.code === 'KeyR' && this.onRestartRequested) {
        this.onRestartRequested();
      }
      if (e.code === 'KeyV' && this.onToggleDebug) {
        this.onToggleDebug();
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
    });

    window.addEventListener('mousedown', (e) => {
      if (this.usesTouchInput || e.sourceCapabilities?.firesTouchEvents) return;
      if (e.target.closest('#ui') || e.target.closest('#start-menu') || e.target.closest('#rig-debug-panel')) return;
      if (!this.isMatchActive()) return;

      if (e.button === 2) this.startAiming(e.clientX, e.clientY);
      else if (e.button === 0) this.attack();
    });

    window.addEventListener('mouseup', (e) => {
      if (!this.usesTouchInput && e.button === 2) {
        this.stopAiming();
      }
    });

    window.addEventListener('blur', () => {
      this.keys = {};
      this.lastMouseX = null;
      this.lastMouseY = null;
      this.stopAiming();
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || this.usesTouchInput) return;
      if (!this.isMatchActive()) {
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        return;
      }

      const overUI = Boolean(e.target.closest('#ui') || e.target.closest('#start-menu') || e.target.closest('#rig-debug-panel'));
      if (overUI && !this.isAiming) {
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        return;
      }

      let dx = e.movementX;
      let dy = e.movementY;
      if (dx === 0 && dy === 0 && this.lastMouseX !== null) {
        dx = e.clientX - this.lastMouseX;
        dy = e.clientY - this.lastMouseY;
      }
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;

      if (this.combatState.alive) this.setCrosshairScreenPos(e.clientX, e.clientY);
      this.lookBy(dx, dy);
    });
  }

  lookBy(deltaX, deltaY) {
    const maxDelta = this.usesTouchInput ? 110 : 65;
    const dx = THREE.MathUtils.clamp(deltaX, -maxDelta, maxDelta);
    const dy = THREE.MathUtils.clamp(deltaY, -maxDelta, maxDelta);
    const sensitivity = this.usesTouchInput ? 2.2 : 1;
    if (!this.combatState.alive) {
      this.camYaw -= dx * 0.0036 * sensitivity;
      this.camPitch = THREE.MathUtils.clamp(this.camPitch + dy * 0.0026 * sensitivity, 0.05, 0.85);
      return;
    }
    this.camYaw -= dx * (this.isAiming ? 0.0022 : 0.0032) * sensitivity;
    this.camPitch = THREE.MathUtils.clamp(
      this.camPitch + dy * (this.isAiming ? 0.0017 : 0.0022) * sensitivity, -0.36, 0.58
    );
  }

  setTouchMode(enabled) {
    if (this.usesTouchInput === enabled) return;
    this.resetTouchInput();
    this.stopAiming();
    this.usesTouchInput = enabled;
    this.lastMouseX = null;
    this.lastMouseY = null;
    this.resetCrosshairToCenter();
  }

  setTouchMovement(x, y) {
    this.touchMove.set(x, y);
  }

  toggleTouchStance(stance) {
    this.touchStance = this.touchStance === stance ? null : stance;
  }

  requestJump() {
    this.touchJumpRequested = true;
  }

  resetTouchInput() {
    this.touchMove.set(0, 0);
    this.touchStance = null;
    this.touchJumpRequested = false;
    if (this.usesTouchInput) this.stopAiming();
  }

  startAiming(x = this.crosshairX, y = this.crosshairY) {
    if (!this.isMatchActive() || !this.combatState.alive) return;
    this.isAiming = true;
    this.crosshairEl.classList.add('aiming');
    this.crosshairEl.classList.toggle('blocking', this.weaponType === 'sword');
    if (this.usesTouchInput) {
      this.resetCrosshairToCenter();
    } else {
      document.body.classList.add('aiming-cursor');
      this.setCrosshairScreenPos(x, y);
    }
  }

  attack() {
    if (!this.isMatchActive() || !this.combatState.alive) return;
    if (this.weaponType === 'sword') this.triggerSwordSwing();
    else if (this.weaponType === 'shotgun') this.fireShotgun();
    else this.fireArrow();
  }

  setCrosshairScreenPos(x, y) {
    this.crosshairX = THREE.MathUtils.clamp(x, 0, this.viewportWidth);
    this.crosshairY = THREE.MathUtils.clamp(y, 0, this.viewportHeight);
    this.crosshairEl.style.left = `${this.crosshairX}px`;
    this.crosshairEl.style.top  = `${this.crosshairY}px`;
    this.aimNDC.set(
      (this.crosshairX / this.viewportWidth) * 2 - 1,
      -(this.crosshairY / this.viewportHeight) * 2 + 1
    );
  }

  resetCrosshairToCenter() {
    this.crosshairX = this.viewportWidth * 0.5;
    this.crosshairY = this.viewportHeight * 0.5;
    this.crosshairEl.style.left = '50%';
    this.crosshairEl.style.top  = '50%';
    this.aimNDC.set(0, 0);
  }

  stopAiming() {
    this.isAiming = false;
    this.crosshairEl.classList.remove('aiming', 'blocking', 'assisted');
    document.body.classList.remove('aiming-cursor');
  }

  handleResize(width, height) {
    this.viewportWidth = width;
    this.viewportHeight = height;
    if (this.isAiming && !this.usesTouchInput) {
      this.setCrosshairScreenPos(this.crosshairX, this.crosshairY);
    } else {
      this.resetCrosshairToCenter();
    }
  }

  _mountActiveWeaponToSocket() {
    this.bowSys.bowPivot.visible = false;
    this.bowSys.stringLine.visible = false;
    this.nockedArrow.visible = false;
    this.swordSys.swordPivot.visible = false;
    this.shotgunSys.shotgunPivot.visible = false;
    this.shotgunSys.muzzleFlash.visible = false;

    if (!this.weaponController) return;
    if (this.weaponType === 'shotgun') {
      this.weaponController.attachWeapon(this.shotgunSys.shotgunPivot, 'shotgun', this.shotgunSys.pump);
    } else if (this.weaponType === 'sword') {
      this.weaponController.attachWeapon(this.swordSys.swordPivot, 'sword');
    } else {
      this.weaponController.attachWeapon(this.bowSys.bowPivot, 'bow');
      this.bowSys.stringLine.visible = true;
      this.nockedArrow.visible = true;
    }
  }

  cycleWeapon() {
    if (!this.rig || !this.hasWeapon()) return;
    const index = WEAPON_CYCLE.indexOf(this.weaponType);
    this.weaponType = WEAPON_CYCLE[(index + 1) % WEAPON_CYCLE.length];
    this.bowDrawAmount = 0;
    this.swingTimer = 0;
    this.swingHasHit = false;
    this.shotgunFlashTimer = 0;
    this._mountActiveWeaponToSocket();
    this.crosshairEl.classList.toggle('blocking', this.isAiming && this.weaponType === 'sword');
    this.onWeaponChanged?.();
  }

  spawn(sourceScene, isFallback, weaponType, spawnPos, animations = []) {
    if (this.weaponController) this.weaponController.detachWeapon();
    if (this.rig) this.scene.remove(this.rig.root);

    this.rig = buildRigInstance(sourceScene, isFallback, animations);
    this.scene.add(this.rig.root);
    this.hitboxes = attachHitboxesToRig(this.rig, this.id, this.team);
    attachTeamMarker(this.rig, this.team, true, false);
    this.weaponController = new WeaponRigController(this.rig);

    this.weaponType = weaponType;
    this.combatState = createCombatantState();
    this.pos.set(spawnPos.x, 0, spawnPos.z);
    if (this.environment) {
      this.environment.resolveCharacterCollision(this.pos, 0.44);
    }

    this.velY = 0;
    this.isGrounded = true;
    this.crouchBlend = 0;
    this.facingAngle = Math.PI;
    this.gaitPhase = 0;
    this.gaitBlend = 0;
    this.bowDrawAmount = 0;
    this.swingTimer = 0;
    this.swingCooldown = 0;
    this.swingCombo = 0;
    this.swingHasHit = false;
    this.shotgunCooldown = 0;
    this.shotgunFlashTimer = 0;
    this.shotgunCameraKick = 0;
    this.camYaw = 0;
    this.camPitch = 0.08;
    this.resetTouchInput();
    this.stopAiming();
    this.resetCrosshairToCenter();

    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.set(0, this.facingAngle, 0);
    this._mountActiveWeaponToSocket();
    updatePlayerHUD(this.combatState, this.weaponType);
  }

  getAimRay() {
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(this.aimNDC, this.camera);
    return raycaster.ray.clone();
  }

  getAimWorldPoint(opponents = this.getOpponents?.() ?? []) {
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(this.aimNDC, this.camera);

    const enemyHitboxes = opponents.flatMap(op => op.hitboxes || []);
    const envMeshes = this.environment ? this.environment.colliderMeshes : [];

    const enemyHits = enemyHitboxes.length > 0 ? raycaster.intersectObjects(enemyHitboxes, false) : [];
    const envHits = envMeshes.length > 0 ? raycaster.intersectObjects(envMeshes, false) : [];

    const closestEnemy = enemyHits.length > 0 ? enemyHits[0] : null;
    const closestEnv = envHits.length > 0 ? envHits[0] : null;

    if (closestEnemy && (!closestEnv || closestEnemy.distance <= closestEnv.distance)) {
      return closestEnemy.point.clone();
    }
    if (closestEnv) {
      return closestEnv.point.clone();
    }

    const pt = new THREE.Vector3();
    const camDist = this.isAiming ? 2.1 : 3.5;
    if (raycaster.ray.direction.y < -0.001) {
      const tGround = -raycaster.ray.origin.y / raycaster.ray.direction.y;
      if (tGround > camDist + 1.5 && tGround < 38) {
        raycaster.ray.at(tGround, pt);
        return pt;
      }
    }
    raycaster.ray.at(32, pt);
    return pt;
  }

  hasWeapon() {
    const limbs = this.combatState.limbs;
    return this.combatState.alive && !this.combatState.weaponDropped && !limbs.armL.severed && !limbs.armR.severed;
  }

  _dropEquippedWeapon(impulseDir) {
    const dropPos = new THREE.Vector3();
    const dropQuat = new THREE.Quaternion();
    const grip = this.rig?.runtime?.weaponNodes?.RightHand_WeaponGripSocket || this.rig?.bones?.handR;
    if (grip) {
      grip.getWorldPosition(dropPos);
      grip.getWorldQuaternion(dropQuat);
    } else {
      dropPos.copy(this.pos).add(new THREE.Vector3(0, 1.2, 0));
    }

    if (this.weaponController) this.weaponController.detachWeapon();
    this.bowSys.bowPivot.visible = false;
    this.bowSys.stringLine.visible = false;
    this.nockedArrow.visible = false;
    this.swordSys.swordPivot.visible = false;
    this.shotgunSys.shotgunPivot.visible = false;
    this.shotgunSys.muzzleFlash.visible = false;
    this.stopAiming();

    this.combat.spawnDroppedWeapon({
      weaponType: this.weaponType,
      team: this.team,
      worldPos: dropPos,
      worldQuat: dropQuat,
      impulseDir
    });
  }

  fireArrow() {
    if (!this.rig || !this.combatState.alive || this.weaponType !== 'bow') return;
    if (!this.hasWeapon()) {
      showEventBanner('ARM SEVERED — WEAPON DROPPED!');
      return;
    }

    const aimPoint = this.getAimWorldPoint();
    const restWorld = new THREE.Vector3();
    this.bowSys.arrowRestAnchor.getWorldPosition(restWorld);

    const launchDir = aimPoint.sub(restWorld).normalize();
    const spawnPos = this.nockedArrow.visible && this.bowDrawAmount > 0.06
      ? this.nockedArrow.position.clone()
      : this.bowSys.topTipAnchor.getWorldPosition(new THREE.Vector3()).lerp(
        this.bowSys.botTipAnchor.getWorldPosition(new THREE.Vector3()), 0.5
      );
    const speed = 32 + this.bowDrawAmount * 22;

    this.combat.spawnArrow({
      ownerId: this.id,
      ownerTeam: this.team,
      isPlayer: true,
      spawnPos,
      launchDir,
      speed
    });

    this.bowDrawAmount = 0;
    if (this.weaponController) this.weaponController.triggerRecoil(0.6, 'bow');
  }

  fireShotgun() {
    if (!this.rig || !this.combatState.alive || this.weaponType !== 'shotgun') return;
    if (!this.hasWeapon()) {
      showEventBanner('ARM SEVERED — WEAPON DROPPED!');
      return;
    }
    if (this.shotgunCooldown > 0) return;

    this.shotgunCooldown = SHOTGUN_CONFIG.COOLDOWN;
    this.shotgunFlashTimer = SHOTGUN_CONFIG.FLASH_DURATION;
    this.shotgunCameraKick = this.crouchBlend > 0.5 ? 0.026 : 0.048;
    if (this.weaponController) this.weaponController.triggerRecoil(1.05, 'shotgun');

    const muzzlePos = this.shotgunSys.muzzleAnchor.getWorldPosition(new THREE.Vector3());

    const opponents = this.getOpponents ? this.getOpponents() : [];
    this.combat.fireShotgunBlast({
      attacker: this.getTargetDescriptor(),
      muzzlePos,
      aimRay: this.getAimRay(),
      opponents,
      environment: this.environment
    });
  }

  triggerSwordSwing() {
    if (!this.rig || !this.combatState.alive || this.weaponType !== 'sword') return;
    if (!this.hasWeapon()) {
      showEventBanner('ARM SEVERED — WEAPON DROPPED!');
      return;
    }
    if (this.swingCooldown > 0) return;

    this.swingTimer = SWORD_CONFIG.SWING_DURATION;
    this.swingCooldown = SWORD_CONFIG.SWING_COOLDOWN;
    this.swingCombo++;
    this.swingHasHit = false;
    this.audio.playSwordSwing(false);
    if (this.weaponController) this.weaponController.triggerRecoil(0.35, 'sword');
  }

  isBlockingSword() {
    return this.hasWeapon() && this.weaponType === 'sword' && this.isAiming && this.swingTimer <= 0;
  }

  getTargetDescriptor() {
    return {
      id: this.id,
      name: this.name,
      team: this.team,
      isCommander: false,
      isPlayer: true,
      weaponType: this.weaponType,
      rig: this.rig,
      pos: this.pos,
      crouchOffset: this.crouchBlend * CROUCH_DROP,
      facingAngle: this.facingAngle,
      isBlocking: this.isBlockingSword(),
      hitboxes: this.hitboxes,
      combatState: this.combatState,
      onArmSevered: (dir) => this._dropEquippedWeapon(dir),
      onHit: () => {
        updatePlayerHUD(this.combatState, this.weaponType);
      },
      onDeath: () => {
        this.stopAiming();
        updatePlayerHUD(this.combatState, this.weaponType);
      }
    };
  }

  _updateBowStringAndNockedArrow(aimPoint) {
    const showBow = this.hasWeapon() && this.weaponType === 'bow';
    this.bowSys.stringLine.visible = showBow;
    const arrowJustReleased = (this.weaponController?.bowReleaseTimer || 0) > 0.14;
    const isDrawingOrAiming = this.isAiming || this.bowDrawAmount > 0.06 || (this.weaponController?.weights?.aim || 0) > 0.15;
    this.nockedArrow.visible = showBow && isDrawingOrAiming && !arrowJustReleased;
    if (!showBow) return;

    this.bowSys.bowPivot.updateMatrixWorld(true);
    const topTipWorld = new THREE.Vector3();
    const botTipWorld = new THREE.Vector3();
    const restWorld = new THREE.Vector3();
    this.bowSys.topTipAnchor.getWorldPosition(topTipWorld);
    this.bowSys.botTipAnchor.getWorldPosition(botTipWorld);
    this.bowSys.arrowRestAnchor.getWorldPosition(restWorld);

    // Pull 3D V-shaped bowstring vertex directly to the actual solved LeftHand nock position when drawing!
    const unDrawnMid = topTipWorld.clone().add(botTipWorld).multiplyScalar(0.5);
    const aimDir = aimPoint
      ? aimPoint.clone().sub(restWorld).normalize()
      : new THREE.Vector3(Math.sin(this.facingAngle), 0, Math.cos(this.facingAngle));

    const drawBlend = THREE.MathUtils.clamp(this.bowDrawAmount * 1.15, 0, 1);
    const nockWorld = (drawBlend > 0.04 && this.weaponController)
      ? unDrawnMid.clone().lerp(this.weaponController.lastTelemetry.nockWorld, drawBlend)
      : unDrawnMid;

    updateBowString3D(this.bowSys, topTipWorld, nockWorld, botTipWorld);

    if (this.nockedArrow.visible) {
      const arrowDir = restWorld.clone().sub(nockWorld);
      if (arrowDir.lengthSq() > 1e-4) arrowDir.normalize();
      else arrowDir.copy(aimDir);

      this.nockedArrow.position.copy(nockWorld);
      this.nockedArrow.up.set(0, 1, 0);
      this.nockedArrow.lookAt(nockWorld.clone().add(arrowDir));
    }
  }

  update(dt) {
    if (!this.rig) return;

    const matchActive = this.isMatchActive();
    const touchJump = this.touchJumpRequested;
    this.touchJumpRequested = false;

    if (!this.combatState.alive) {
      this.combatState.collapse = Math.min(1, this.combatState.collapse + dt * 2.8);
      this.rig.root.rotation.x = this.combatState.collapse * (Math.PI / 2);
      const floorY = this.environment ? this.environment.getFloorHeightAt(this.pos.x, this.pos.z, this.pos.y) : 0;
      this.rig.root.position.set(this.pos.x, floorY + this.combatState.collapse * 0.14, this.pos.z);

      this.bowSys.bowPivot.visible = false;
      this.bowSys.stringLine.visible = false;
      this.nockedArrow.visible = false;
      this.swordSys.swordPivot.visible = false;
      this.shotgunSys.shotgunPivot.visible = false;
      this.shotgunSys.muzzleFlash.visible = false;

      const camTarget = this.pos.clone().add(new THREE.Vector3(0, 0.85, 0));
      const specDist = 6.5;
      const camOffset = new THREE.Vector3(
        Math.sin(this.camYaw) * Math.cos(this.camPitch) * specDist,
        Math.max(1.8, Math.sin(this.camPitch) * specDist + 1.8),
        Math.cos(this.camYaw) * Math.cos(this.camPitch) * specDist
      );
      this.camera.position.lerp(camTarget.clone().add(camOffset), 5 * dt);
      this.camera.lookAt(camTarget);
      this.camera.updateMatrixWorld();
      return;
    }

    if (this.shotgunCooldown > 0) this.shotgunCooldown = Math.max(0, this.shotgunCooldown - dt);
    if (this.shotgunFlashTimer > 0) this.shotgunFlashTimer = Math.max(0, this.shotgunFlashTimer - dt);
    updateShotgunFlash(this.shotgunSys, this.weaponType === 'shotgun' ? this.shotgunFlashTimer : 0);

    const lostLegCount = (this.combatState.limbs.legL.severed ? 1 : 0) + (this.combatState.limbs.legR.severed ? 1 : 0);
    const wantsCrouch = matchActive && (this.keys.KeyC || this.touchStance === 'crouch') && this.isGrounded && lostLegCount < 2;
    this.crouchBlend = THREE.MathUtils.damp(this.crouchBlend, wantsCrouch ? 1 : 0, 17, dt);
    const crouchOffset = this.crouchBlend * CROUCH_DROP;
    this.rig.wrapper.position.y = -crouchOffset;

    let swingProgress = 0;
    if (this.swingCooldown > 0) this.swingCooldown = Math.max(0, this.swingCooldown - dt);
    if (this.swingTimer > 0) {
      const lostArms = (this.combatState.limbs.armL.severed ? 1 : 0) + (this.combatState.limbs.armR.severed ? 1 : 0);
      const totalDur = SWORD_CONFIG.SWING_DURATION * (lostArms === 0 ? 1.0 : (lostArms === 1 ? 1.25 : 1.55));
      this.swingTimer = Math.max(0, this.swingTimer - dt);
      swingProgress = 1 - (this.swingTimer / totalDur);

      if (
        !this.swingHasHit &&
        swingProgress >= SWORD_CONFIG.HIT_WINDOW_START &&
        swingProgress <= SWORD_CONFIG.HIT_WINDOW_END
      ) {
        const opponents = this.getOpponents ? this.getOpponents() : [];
        const landed = this.combat.performMeleeStrike({
          attacker: this.getTargetDescriptor(),
          aimRay: this.getAimRay(),
          opponents,
          environment: this.environment
        });
        if (landed) this.swingHasHit = true;
      }
    }

    const lostArms = (this.combatState.limbs.armL.severed ? 1 : 0) + (this.combatState.limbs.armR.severed ? 1 : 0);
    const drawRate = lostArms === 0 ? 9 : (lostArms === 1 ? 5 : 3);
    this.bowDrawAmount = THREE.MathUtils.damp(
      this.bowDrawAmount,
      (this.weaponType === 'bow' && this.isAiming && matchActive) ? 1 : 0,
      drawRate,
      dt
    );

    if (matchActive && !this.usesTouchInput) {
      const edgeThresholdX = 0.72;
      if (Math.abs(this.aimNDC.x) > edgeThresholdX) {
        const excess = (Math.abs(this.aimNDC.x) - edgeThresholdX) / (1 - edgeThresholdX);
        this.camYaw -= Math.sign(this.aimNDC.x) * excess * 1.65 * dt;
      }
      const edgeThresholdY = 0.75;
      if (Math.abs(this.aimNDC.y) > edgeThresholdY) {
        const excess = (Math.abs(this.aimNDC.y) - edgeThresholdY) / (1 - edgeThresholdY);
        this.camPitch = THREE.MathUtils.clamp(
          this.camPitch - Math.sign(this.aimNDC.y) * excess * 0.9 * dt,
          -0.36,
          0.58
        );
      }
    }

    const forward = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const right   = new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));
    const moveDir = new THREE.Vector3();
    let movementStrength = 1;

    if (matchActive) {
      if (this.keys['KeyW'] || this.keys['ArrowUp'])    moveDir.add(forward);
      if (this.keys['KeyS'] || this.keys['ArrowDown'])  moveDir.sub(forward);
      if (this.keys['KeyD'] || this.keys['ArrowRight']) moveDir.add(right);
      if (this.keys['KeyA'] || this.keys['ArrowLeft'])  moveDir.sub(right);
      if (moveDir.lengthSq() === 0) {
        moveDir.addScaledVector(right, this.touchMove.x).addScaledVector(forward, -this.touchMove.y);
        movementStrength = Math.min(1, this.touchMove.length());
      }
    }

    const legSpeedMult = lostLegCount === 0 ? 1.0 : (lostLegCount === 1 ? 0.56 : 0.28);
    const isMoving = moveDir.lengthSq() > 0.01;
    const wantsRun = this.keys.ShiftLeft || this.keys.ShiftRight || this.touchStance === 'run';
    const isRunning = isMoving && !this.isAiming && !wantsCrouch && wantsRun && lostLegCount === 0;

    if (isMoving) {
      moveDir.normalize();
      const baseSpeed = isRunning
        ? 7.2
        : (this.isAiming ? 2.1 : 3.6);
      const stanceSpeed = THREE.MathUtils.lerp(1, CROUCH_SPEED_MULTIPLIER, this.crouchBlend);
      this.pos.addScaledVector(moveDir, baseSpeed * legSpeedMult * stanceSpeed * movementStrength * dt);
      if (this.environment) {
        this.environment.resolveCharacterCollision(this.pos, 0.42, 1.75 - crouchOffset);
      }
    }

    // Ground & ramp/rooftop elevation support
    const floorY = this.environment
      ? this.environment.getFloorHeightAt(this.pos.x, this.pos.z, this.pos.y)
      : 0;

    if (matchActive && (this.keys.Space || touchJump) && !wantsCrouch && this.isGrounded && lostLegCount < 2) {
      this.velY = lostLegCount === 1 ? 3.9 : 5.8;
      this.isGrounded = false;
    }

    if (this.isGrounded && floorY < this.pos.y && this.pos.y - floorY < 0.75) {
      this.pos.y = floorY;
      this.velY = 0;
    } else {
      this.velY -= 16 * dt;
      this.pos.y += this.velY * dt;
      if (this.pos.y <= floorY) {
        this.pos.y = floorY;
        this.velY = 0;
        this.isGrounded = true;
      }
    }

    const opponents = this.getOpponents?.() ?? [];
    const aimPoint = this.getAimWorldPoint(opponents);
    const archerEyePos = this.pos.clone().add(new THREE.Vector3(0, 1.48 - crouchOffset, 0));
    const toAim = aimPoint.clone().sub(archerEyePos);
    const aimDirWorld = toAim.lengthSq() > 0.01 ? toAim.normalize() : forward.clone();
    const aimWorldYaw = Math.atan2(aimDirWorld.x, aimDirWorld.z);

    // Character faces sideways (-0.82 rad) during archery aim so +X bow shoulder points straight at target
    // and -X draw shoulder sits cleanly behind to pull string to cheek!
    const hasWep = this.hasWeapon();
    const archeryStanceOffset = (hasWep && this.weaponType === 'bow' && (this.isAiming || this.bowDrawAmount > 0.08))
      ? -0.96
      : 0;
    const desiredFacing = (hasWep && (this.isAiming || swingProgress > 0 || (this.weaponController?.recoilKick > 0.05)))
      ? (aimWorldYaw + archeryStanceOffset)
      : (isMoving ? Math.atan2(moveDir.x, moveDir.z) : this.facingAngle);

    let diff = desiredFacing - this.facingAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.facingAngle += diff * Math.min(1, 16 * dt);

    // Expressive walking & fast sprinting leg locomotion (thighs, knees, ankles + vertical hip bob)
    const activeWalk = isMoving && this.isGrounded && lostLegCount < 2;
    this.gaitBlend = THREE.MathUtils.damp(this.gaitBlend, activeWalk ? 1 : 0, 12, dt);

    if (activeWalk) {
      const strideRate = isRunning ? 16.5 : 10.5;
      this.gaitPhase += dt * (strideRate * legSpeedMult);
    }

    const t = this.gaitPhase;
    const g = this.gaitBlend;
    const strideAmp = isRunning ? 0.96 : 0.62;
    const kneeAmp   = isRunning ? 1.32 : 0.88;
    const footAmp   = isRunning ? 0.48 : 0.28;
    const bobAmp    = isRunning ? 0.068 : 0.036;

    const hipBobY = Math.abs(Math.sin(t)) * bobAmp * g;

    // If BOTH legs severed, drop lower cleanly while still keeping weapon & ability to fire!
    const legDropY = lostLegCount >= 2 ? -0.42 : 0;
    this.rig.root.position.set(this.pos.x, this.pos.y + legDropY + hipBobY, this.pos.z);
    this.rig.root.rotation.set(0, this.facingAngle, 0);

    const gait = g > 0.005 ? g : 0;
    for (const [side, phase] of [['L', t], ['R', t + Math.PI]]) {
      setLegPose(this.rig, side, -Math.sin(phase) * strideAmp * gait,
        Math.max(0, Math.sin(phase + 0.65)) * kneeAmp * gait, Math.cos(phase) * footAmp * gait, this.crouchBlend);
    }
    setJointPose(this.rig, 'hips', 0, 0, Math.sin(t) * (isRunning ? 0.14 : 0.08) * gait);

    // Keep relaxed arm swing phase locked in opposite phase to the legs
    if (this.weaponController) {
      this.weaponController.swayPhase = this.gaitPhase;
      this.weaponController.update({
        dt,
        weaponType: this.weaponType,
        isMoving,
        isRunning,
        isAiming: hasWep && this.isAiming && matchActive,
        isBlocking: this.isBlockingSword(),
        drawAmount: hasWep ? this.bowDrawAmount : 0,
        swingProgress,
        swingCombo: this.swingCombo,
        aimPoint,
        facingAngle: this.facingAngle,
        severedLimbs: this.combatState.limbs,
        hasWeapon: hasWep,
        alive: this.combatState.alive
      });
    }

    this._updateBowStringAndNockedArrow(aimPoint);

    // Subtle sprint FOV widen (56° -> 63°) so sprinting feels genuinely fast!
    const portraitFov = this.usesTouchInput ? THREE.MathUtils.clamp((1 - this.camera.aspect) * 37, 0, 24) : 0;
    const targetFov = (isRunning ? 63 : (this.isAiming ? 50 : 56)) + portraitFov;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 8, dt);
      this.camera.updateProjectionMatrix();
    }

    // Over-the-draw-shoulder camera so the backward-pulled arm, visible arrow, V-string, and bow are framed cleanly
    const camDist = this.isAiming ? (this.weaponType === 'sword' ? 2.45 : 2.15) : 3.55;
    const shoulderOffset = new THREE.Vector3(this.isAiming && this.weaponType === 'bow' ? 0.68 : 0.54, 1.50 - crouchOffset, 0)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), this.camYaw);
    const camTarget = this.pos.clone().add(shoulderOffset);
    const camOffset = new THREE.Vector3(
      Math.sin(this.camYaw) * Math.cos(this.camPitch) * camDist,
      Math.sin(this.camPitch) * camDist,
      Math.cos(this.camYaw) * Math.cos(this.camPitch) * camDist
    );
    this.camera.position.lerp(camTarget.clone().add(camOffset), 14 * dt);
    const cameraAimPitch = this.camPitch - this.shotgunCameraKick;
    this.shotgunCameraKick = THREE.MathUtils.damp(this.shotgunCameraKick, 0, 13, dt);
    this.camera.lookAt(
      camTarget.clone().add(new THREE.Vector3(-Math.sin(this.camYaw) * 6, -cameraAimPitch * 4, -Math.cos(this.camYaw) * 6))
    );
    const useAssist = matchActive && this.usesTouchInput && this.isAiming && hasWep && this.weaponType !== 'sword';
    const weaponAnchor = this.weaponType === 'shotgun' ? this.shotgunSys.muzzleAnchor : this.bowSys.arrowRestAnchor;
    const assisted = useAssist && this.mobileAimAssist.apply(this.camera, opponents, this.environment, weaponAnchor);
    this.crosshairEl.classList.toggle('assisted', assisted);
    this.camera.updateMatrixWorld();
  }
}
