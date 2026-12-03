import * as THREE from 'three';
import {
  MAX_HP, AI_CONFIG, CROUCH_DROP, CROUCH_SPEED_MULTIPLIER, SWORD_CONFIG, SHOTGUN_CONFIG, TEAM_COLORS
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
  updateShotgunFlash,
  disposeWeaponVisuals
} from './weapons.js?v=12';
import { WeaponRigController } from './weaponRigController.js?v=12';
import { createCombatantState } from './combat.js?v=12';

const openingRadius = 2.2;
const openingCircleTime = 1.15;

function getOpeningAngle(slotIndex) {
  return Math.PI * (0.25 + (slotIndex - 1) * 0.5);
}

export function getSquadSpawn(leader, slotIndex) {
  if (slotIndex === 0) return leader;
  const angle = getOpeningAngle(slotIndex);
  return { x: leader.x + Math.cos(angle) * openingRadius, z: leader.z + Math.sin(angle) * openingRadius };
}

export class AIFighterController {
  constructor({
    id,
    name,
    team,
    slotIndex = 0,
    isCommander = false,
    maxHp = MAX_HP,
    scene,
    combat,
    audio,
    environment,
    getAllFighters,
    getPlayerPos,
    isMatchActive
  }) {
    this.id = id;
    this.name = name;
    this.team = team;
    this.slotIndex = slotIndex;
    this.isCommander = isCommander;
    this.maxHp = maxHp;
    this.isPlayer = false;

    this.scene = scene;
    this.combat = combat;
    this.audio = audio;
    this.environment = environment;
    this.getAllFighters = getAllFighters;
    this.getPlayerPos = getPlayerPos;
    this.isMatchActive = isMatchActive;

    const palette = TEAM_COLORS[team] || TEAM_COLORS.B;

    this.rig = null;
    this.weaponController = null;
    this.hitboxes = [];
    this.combatState = createCombatantState(maxHp);
    this.weaponType = 'bow';

    this.bowSys = createBowSystem(scene, palette.bowStave);
    this.nockedArrow = createArrowMesh(palette.fletch);
    scene.add(this.nockedArrow);
    this.swordSys = createSwordSystem(
      scene,
      palette.bladeTint,
      isCommander ? 0xffd54f : palette.guardColor
    );
    this.shotgunSys = createShotgunSystem(scene, isCommander ? 0xffd54f : palette.accent);

    this.pos = new THREE.Vector3();
    this.smoothVel = new THREE.Vector3();
    this.facingAngle = team === 'A' ? Math.PI : 0;
    this.gaitPhase = Math.random() * Math.PI * 2;
    this.bowDrawAmount = 0;
    this.crouchBlend = 0;
    this.crouchCheckTimer = 0;
    this.crouchHold = 0;
    this.openingElapsed = 0;
    this.disperseAt = 0;
    this.disperseUntil = 0;
    this.disperseDirection = new THREE.Vector3();
    this.towerScout = false;
    this.towerRoute = null;
    this.towerWaypoint = 0;

    // AI state
    this.aiState = 'strafe';
    this.strafeDir = Math.random() < 0.5 ? 1 : -1;
    this.strafeFlipTimer = 1.6 + Math.random() * 2.0;
    this.fireCooldown = 0.8 + Math.random() * 1.4;
    this.drawElapsed = 0;
    this.staggerTimer = 0;
    this.targetPart = 'head';
    this.currentAimPoint = new THREE.Vector3(0, 1.4, 0);

    // Melee state
    this.meleeCooldown = 0.5 + Math.random() * 0.7;
    this.windupElapsed = 0;
    this.swingTimer = 0;
    this.swingCombo = 0;
    this.swingHasHit = false;

    // Shotgun state
    this.shotgunCooldown = 0.9 + Math.random() * 0.7;
    this.shotgunFlashTimer = 0;

    // Commander Last-Stand mode ('none' | 'hide_in_house' | 'snipe_rooftop')
    this.lastStandMode = 'none';
    this.lastStandStage = 0;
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

  activateLastStand(mode) {
    if (!this.isCommander || !this.combatState.alive) return;
    this.lastStandMode = mode;
    this.lastStandStage = 0;
    this.towerRoute = null;
    this.aiState = 'strafe';
    this.staggerTimer = 0;
    if (mode === 'snipe_rooftop' && this.weaponType === 'sword') {
      this.weaponType = 'bow';
      this._mountActiveWeaponToSocket();
    }
  }

  spawn(sourceScene, isFallback, weaponType, spawnPos, animations = []) {
    if (this.weaponController) this.weaponController.detachWeapon();
    if (this.rig) this.scene.remove(this.rig.root);

    this.rig = buildRigInstance(sourceScene, isFallback, animations);
    this.scene.add(this.rig.root);
    this.hitboxes = attachHitboxesToRig(this.rig, this.id, this.team);
    attachTeamMarker(this.rig, this.team, false, this.isCommander);
    this.weaponController = new WeaponRigController(this.rig);

    this.weaponType = weaponType;
    this.combatState = createCombatantState(this.maxHp);
    this.pos.set(spawnPos.x, 0, spawnPos.z);
    this.smoothVel.set(0, 0, 0);
    if (this.environment) {
      this.environment.resolveCharacterCollision(this.pos, 0.44);
    }

    this.facingAngle = this.team === 'A' ? Math.PI : 0;
    this.bowDrawAmount = 0;
    this.aiState = weaponType === 'sword' ? 'chase' : 'strafe';
    this.strafeDir = Math.random() < 0.5 ? 1 : -1;
    this.strafeFlipTimer = 1.5 + Math.random() * 2.2;
    this.fireCooldown = 0.9 + Math.random() * 1.5;
    this.drawElapsed = 0;
    this.staggerTimer = 0;
    this.meleeCooldown = 0.5 + Math.random() * 0.7;
    this.windupElapsed = 0;
    this.swingTimer = 0;
    this.swingCombo = 0;
    this.swingHasHit = false;
    this.shotgunCooldown = 1.1 + Math.random() * 0.7;
    this.shotgunFlashTimer = 0;
    this.crouchBlend = 0;
    this.crouchCheckTimer = Math.random() * 0.8;
    this.crouchHold = 0;
    this.openingElapsed = 0;
    this.disperseAt = openingCircleTime + Math.random() * 0.65;
    this.disperseUntil = this.disperseAt + 0.85 + Math.random() * 0.8;
    const scatterAngle = getOpeningAngle(this.slotIndex) + (Math.random() - 0.5) * 1.4;
    this.disperseDirection.set(Math.cos(scatterAngle), 0, Math.sin(scatterAngle));
    this.towerRoute = null;
    this.lastStandMode = 'none';
    this.lastStandStage = 0;

    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.set(0, this.facingAngle, 0);
    this._mountActiveWeaponToSocket();
  }

  dispose() {
    if (this.weaponController) {
      this.weaponController.detachWeapon();
      this.weaponController = null;
    }
    if (this.rig) {
      this.scene.remove(this.rig.root);
      this.rig = null;
    }
    disposeWeaponVisuals(this.scene, this.bowSys, this.nockedArrow, this.swordSys, this.shotgunSys);
    this.hitboxes = [];
  }

  _findNearestOpponent(allFighters) {
    let best = null;
    let bestDistSq = Infinity;
    for (const f of allFighters) {
      if (f.team === this.team || !f.combatState.alive) continue;
      const dSq = this.pos.distanceToSquared(f.pos);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = f;
      }
    }
    return best;
  }

  _computeDynamicFormationPoint(allFighters, playerPos, target) {
    const aliveTeammatesSameRole = allFighters
      .filter(f => f.team === this.team && !f.isPlayer && f.combatState.alive && f.weaponType === this.weaponType)
      .sort((a, b) => a.id.localeCompare(b.id));

    const myRank = Math.max(0, aliveTeammatesSameRole.findIndex(f => f.id === this.id));
    const roleCount = Math.max(1, aliveTeammatesSameRole.length);
    const centeredOffset = myRank - (roleCount - 1) * 0.5;

    const teamBAlive = allFighters.filter(f => f.team === 'B' && f.combatState.alive);
    const enemyCentroid = new THREE.Vector3();
    if (teamBAlive.length > 0) {
      for (const e of teamBAlive) enemyCentroid.add(e.pos);
      enemyCentroid.divideScalar(teamBAlive.length);
    } else {
      enemyCentroid.copy(playerPos).add(new THREE.Vector3(0, 0, -10));
    }

    const battleForward = new THREE.Vector3(
      enemyCentroid.x - playerPos.x,
      0,
      enemyCentroid.z - playerPos.z
    );
    if (battleForward.lengthSq() < 0.04) battleForward.set(0, 0, -1);
    else battleForward.normalize();
    const battleRight = new THREE.Vector3(-battleForward.z, 0, battleForward.x);

    const slotWorld = new THREE.Vector3();

    if (this.team === 'A') {
      if (this.weaponType === 'sword') {
        const forwardDist = 3.2 - Math.abs(centeredOffset) * 0.55;
        const lateralDist = centeredOffset * 2.75 + (centeredOffset === 0 ? 1.4 : 0);
        slotWorld.copy(playerPos).addScaledVector(battleForward, forwardDist).addScaledVector(battleRight, lateralDist);
      } else {
        const forwardDist = -1.6 - Math.abs(centeredOffset) * 0.45;
        const lateralDist = centeredOffset * 3.4 + (centeredOffset === 0 ? -2.2 : 0);
        slotWorld.copy(playerPos).addScaledVector(battleForward, forwardDist).addScaledVector(battleRight, lateralDist);
      }
    } else {
      const aliveBCount = teamBAlive.length;
      if (this.weaponType === 'sword') {
        const baseRange = (this.isCommander && aliveBCount > 1) ? 5.2 : 3.2;
        const lateralDist = centeredOffset * 2.5;
        slotWorld.copy(playerPos).addScaledVector(battleForward, baseRange).addScaledVector(battleRight, lateralDist);
      } else {
        const baseRange = (this.isCommander && aliveBCount > 1) ? 11.4 : 9.2;
        const curveBack = Math.abs(centeredOffset) * 0.85;
        const lateralDist = centeredOffset * 3.6;
        slotWorld.copy(playerPos).addScaledVector(battleForward, baseRange + curveBack).addScaledVector(battleRight, lateralDist);
      }
    }

    slotWorld.x = THREE.MathUtils.clamp(slotWorld.x, -23, 23);
    slotWorld.z = THREE.MathUtils.clamp(slotWorld.z, -23, 23);
    slotWorld.y = 0;

    if (this.weaponType === 'sword' && target && this.pos.distanceTo(target.pos) < 5.5) {
      slotWorld.lerp(target.pos, 0.72);
    }

    return slotWorld;
  }

  _chooseTargetBodyPart(targetState) {
    const candidates = [
      { id: 'head',  weight: this.isCommander ? 4.5 : 3.4 },
      { id: 'torso', weight: 1.8 },
      { id: 'armL',  weight: 1.3 },
      { id: 'armR',  weight: 1.3 },
      { id: 'legL',  weight: 1.2 },
      { id: 'legR',  weight: 1.2 }
    ].filter(c => c.id === 'torso' || !targetState.limbs[c.id]?.severed);

    const total = candidates.reduce((acc, c) => acc + c.weight, 0);
    let r = Math.random() * total;
    for (const c of candidates) {
      r -= c.weight;
      if (r <= 0) return c.id;
    }
    return 'head';
  }

  _getTargetPartWorldPoint(targetDesc, partId) {
    const base = targetDesc.pos.clone();
    base.y -= targetDesc.crouchOffset ?? 0;
    if (partId === 'torso') return base.add(new THREE.Vector3(0, 1.15, 0));
    const boneMap = { head: 'head', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR' };
    const bone = targetDesc.rig?.bones?.[boneMap[partId]];
    if (bone) {
      const worldPt = new THREE.Vector3();
      bone.getWorldPosition(worldPt);
      if (partId === 'head') worldPt.y += 0.1;
      return worldPt;
    }
    const fallbackY = partId === 'head' ? 1.62 : (partId.startsWith('arm') ? 1.28 : 0.6);
    return base.add(new THREE.Vector3(0, fallbackY, 0));
  }

  _steerAroundCover(desiredDir) {
    if (!this.environment || desiredDir.lengthSq() < 0.001) return desiredDir;
    const baseDir = desiredDir.clone().normalize();
    if (!this.environment.isDirectionBlocked(this.pos, baseDir, 1.55)) return baseDir;
    const angles = [0.65, -0.65, 1.25, -1.25, Math.PI * 0.5, -Math.PI * 0.5];
    for (const ang of angles) {
      const candidate = baseDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), ang);
      if (!this.environment.isDirectionBlocked(this.pos, candidate, 1.55)) return candidate;
    }
    return new THREE.Vector3(-baseDir.z * this.strafeDir, 0, baseDir.x * this.strafeDir).normalize();
  }

  _computeCrowdSeparation(allFighters) {
    const sep = new THREE.Vector3();
    for (const other of allFighters) {
      if (other.id === this.id || !other.combatState.alive) continue;
      if (Math.abs(other.pos.y - this.pos.y) > 1.5) continue;
      const dx = this.pos.x - other.pos.x;
      const dz = this.pos.z - other.pos.z;
      const distSq = dx * dx + dz * dz;
      const minSep = 1.4;
      if (distSq > 0.0001 && distSq < minSep * minSep) {
        const dist = Math.sqrt(distSq);
        const strength = (minSep - dist) / minSep;
        sep.x += (dx / dist) * strength * 1.5;
        sep.z += (dz / dist) * strength * 1.5;
      }
    }
    return sep;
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
    this.aiState = 'strafe';
    this.drawElapsed = 0;

    this.combat.spawnDroppedWeapon({
      weaponType: this.weaponType,
      team: this.team,
      worldPos: dropPos,
      worldQuat: dropQuat,
      impulseDir
    });
  }

  _fireAtTarget(aimPoint, isSniper = false) {
    if (!this.hasWeapon()) return;
    const restWorld = new THREE.Vector3();
    this.bowSys.arrowRestAnchor.getWorldPosition(restWorld);

    const toTarget = aimPoint.clone().sub(restWorld);
    const dist = toTarget.length();
    const speed = isSniper ? AI_CONFIG.ARROW_SPEED * 1.3 : AI_CONFIG.ARROW_SPEED;
    const flightTime = dist / speed;

    const compensatedTarget = aimPoint.clone();
    compensatedTarget.y += 0.5 * 9.8 * flightTime * flightTime;

    const launchDir = compensatedTarget.sub(restWorld).normalize();
    const baseSpread = isSniper
      ? AI_CONFIG.BASE_SPREAD * 0.42
      : (this.isCommander ? AI_CONFIG.BASE_SPREAD * 0.72 : AI_CONFIG.BASE_SPREAD);
    launchDir.x += (Math.random() - 0.5) * baseSpread;
    launchDir.y += (Math.random() - 0.5) * baseSpread * 0.7;
    launchDir.z += (Math.random() - 0.5) * baseSpread;
    launchDir.normalize();

    const spawnPos = this.nockedArrow.position.clone();
    this.combat.spawnArrow({
      ownerId: this.id,
      ownerTeam: this.team,
      isPlayer: false,
      spawnPos,
      launchDir,
      speed
    });

    this.bowDrawAmount = 0;
    if (this.weaponController) this.weaponController.triggerRecoil(0.55, 'bow');
  }

  _fireShotgunAtTarget(aimPoint, allFighters) {
    if (!this.hasWeapon()) return;
    const muzzlePos = this.shotgunSys.muzzleAnchor.getWorldPosition(new THREE.Vector3());

    const dir = aimPoint.clone().sub(muzzlePos).normalize();
    const spread = 0.045;
    dir.x += (Math.random() - 0.5) * spread;
    dir.y += (Math.random() - 0.5) * spread * 0.6;
    dir.z += (Math.random() - 0.5) * spread;
    dir.normalize();

    this.shotgunFlashTimer = SHOTGUN_CONFIG.FLASH_DURATION;
    if (this.weaponController) this.weaponController.triggerRecoil(1.0, 'shotgun');
    const opponents = allFighters.filter(f => f.team !== this.team && f.combatState.alive);

    this.combat.fireShotgunBlast({
      attacker: this.getTargetDescriptor(),
      muzzlePos,
      aimRay: new THREE.Ray(muzzlePos, dir),
      opponents,
      environment: this.environment
    });
  }

  _updateBowStringAndNockedArrow(aimPoint) {
    const showBow = this.hasWeapon() && this.weaponType === 'bow';
    this.bowSys.stringLine.visible = showBow;
    const arrowJustReleased = (this.weaponController?.bowReleaseTimer || 0) > 0.14;
    const isDrawingOrAiming = this.aiState === 'aim' || this.bowDrawAmount > 0.06 || (this.weaponController?.weights?.aim || 0) > 0.15;
    this.nockedArrow.visible = showBow && isDrawingOrAiming && !arrowJustReleased;
    if (!showBow) return;

    this.bowSys.bowPivot.updateMatrixWorld(true);
    const topTipWorld = new THREE.Vector3();
    const botTipWorld = new THREE.Vector3();
    const restWorld = new THREE.Vector3();
    this.bowSys.topTipAnchor.getWorldPosition(topTipWorld);
    this.bowSys.botTipAnchor.getWorldPosition(botTipWorld);
    this.bowSys.arrowRestAnchor.getWorldPosition(restWorld);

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

  getTargetDescriptor() {
    return {
      id: this.id,
      name: this.name,
      team: this.team,
      isCommander: this.isCommander,
      lastStandMode: this.lastStandMode,
      isPlayer: false,
      weaponType: this.weaponType,
      rig: this.rig,
      pos: this.pos,
      crouchOffset: this.crouchBlend * CROUCH_DROP,
      facingAngle: this.facingAngle,
      isBlocking: false,
      hitboxes: this.hitboxes,
      combatState: this.combatState,
      onArmSevered: (dir) => this._dropEquippedWeapon(dir),
      onHit: (_limbId, isSevere) => {
        if (!this.combatState.alive) return;
        this.staggerTimer = isSevere ? 0.55 : 0.18;
        if (this.lastStandMode === 'none' || this.lastStandStage >= 2) {
          this.aiState = 'stagger';
        }
        this.drawElapsed = Math.max(0, this.drawElapsed - 0.35);
        this.windupElapsed = 0;
        this.swingTimer = 0;
      },
      onDeath: () => {
        this.aiState = 'dead';
      }
    };
  }

  _computeOpeningMove(dt, allFighters, playerPos) {
    this.openingElapsed += dt;
    if (this.isCommander) return this.openingElapsed < openingCircleTime ? new THREE.Vector3() : null;
    if (this.openingElapsed >= this.disperseUntil) return null;
    if (this.openingElapsed >= this.disperseAt) return this.disperseDirection;

    const leader = this.team === 'A' ? allFighters.find(f => f.isPlayer) : allFighters.find(f => f.isCommander);
    if (!leader?.combatState.alive) return null;
    const center = this.team === 'A' ? playerPos : leader.pos;
    const orbit = Math.min(this.openingElapsed, openingCircleTime) * (this.team === 'A' ? -0.50 : -0.72);
    const angle = getOpeningAngle(this.slotIndex) + orbit;
    return new THREE.Vector3(
      center.x + Math.cos(angle) * openingRadius - this.pos.x, 0,
      center.z + Math.sin(angle) * openingRadius - this.pos.z
    );
  }

  _updateCrouch(dt, target, canCrouch) {
    this.crouchCheckTimer -= dt;
    this.crouchHold = Math.max(0, this.crouchHold - dt);
    const toTarget = target?.pos.clone().sub(this.pos);
    if (!canCrouch || !toTarget || toTarget.lengthSq() < 16) {
      this.crouchHold = 0;
    } else if (this.crouchCheckTimer <= 0 && target.weaponType !== 'sword' && toTarget.lengthSq() < 484) {
      toTarget.y = 0;
      const nearCover = this.environment?.isDirectionBlocked(this.pos, toTarget, 2.7);
      if (nearCover || Math.random() < 0.3) this.crouchHold = 0.7 + Math.random() * 0.75;
      this.crouchCheckTimer = 1.7 + Math.random() * 1.7;
    }
    this.crouchBlend = THREE.MathUtils.damp(this.crouchBlend, this.crouchHold > 0 ? 1 : 0, 15, dt);
    this.rig.wrapper.position.y = -this.crouchBlend * CROUCH_DROP;
  }

  _computeTowerMove() {
    const tower = this.environment.sniperTower;
    const { rampStartPos, rampTopPos, roofPos, roofY } = tower;
    if (!this.towerRoute) {
      const route = [];
      const roofFloor = this.environment.getFloorHeightAt(this.pos.x, this.pos.z, this.pos.y);
      if (this.pos.y < roofY - 0.35 || roofFloor < roofY - 0.1) {
        const onRamp = roofFloor > 0.15 && this.pos.y > 0.15 && Math.abs(this.pos.x - rampStartPos.x) < 1.0
          && this.pos.z >= rampTopPos.z && this.pos.z <= rampStartPos.z;
        if (!onRamp) {
          // Approach the foot of the ramp along an open lane beside the tower.
          if (this.pos.z < rampStartPos.z - 0.7) {
            const laneX = this.pos.x > roofPos.x + 0.4 ? roofPos.x + 3.5 : rampStartPos.x - 1.85;
            route.push(
              { pos: new THREE.Vector3(laneX, 0, this.pos.z), radius: 0.6 },
              { pos: new THREE.Vector3(laneX, 0, rampStartPos.z + 0.15), radius: 0.65 }
            );
          }
          route.push({ pos: rampStartPos, radius: 0.45 });
        }
        route.push({ pos: rampTopPos, radius: 0.65, height: roofY - 0.35, ramp: true });
      }
      this.towerRoute = route;
      this.towerWaypoint = 0;
    }
    while (this.towerWaypoint < this.towerRoute.length) {
      const step = this.towerRoute[this.towerWaypoint];
      const dir = new THREE.Vector3(step.pos.x - this.pos.x, 0, step.pos.z - this.pos.z);
      if (dir.length() > step.radius || (step.height && this.pos.y < step.height)) {
        return { dir, bypassSteer: Boolean(step.ramp), inPosition: false };
      }
      this.towerWaypoint++;
    }
    if (this.pos.y < roofY - 0.5) {
      this.towerRoute = null;
      return { dir: new THREE.Vector3(), bypassSteer: false, inPosition: false };
    }
    const dir = new THREE.Vector3(roofPos.x - this.pos.x, 0, roofPos.z - this.pos.z);
    return { dir: dir.length() > 0.7 ? dir : new THREE.Vector3(), bypassSteer: true, inPosition: true };
  }

  _computeCommanderLastStandMove() {
    if (!this.environment) return { dir: new THREE.Vector3(), bypassSteer: false, inPosition: true };

    if (this.lastStandMode === 'hide_in_house') {
      const sh = this.environment.safeHouse;
      if (this.lastStandStage === 0) {
        const toDoor = new THREE.Vector3(sh.doorEntryPos.x - this.pos.x, 0, sh.doorEntryPos.z - this.pos.z);
        if (toDoor.length() < 1.1) this.lastStandStage = 1;
        else return { dir: toDoor.normalize(), bypassSteer: false, inPosition: false };
      }
      if (this.lastStandStage === 1) {
        const toInside = new THREE.Vector3(sh.interiorPos.x - this.pos.x, 0, sh.interiorPos.z - this.pos.z);
        if (toInside.length() < 0.85) this.lastStandStage = 2;
        else return { dir: toInside.normalize(), bypassSteer: true, inPosition: false };
      }
      const toCenter = new THREE.Vector3(sh.interiorPos.x - this.pos.x, 0, sh.interiorPos.z - this.pos.z);
      return { dir: toCenter.length() > 1.3 ? toCenter.normalize() : new THREE.Vector3(), bypassSteer: true, inPosition: true };
    }

    if (this.lastStandMode === 'snipe_rooftop') {
      const move = this._computeTowerMove();
      this.lastStandStage = move.inPosition ? 2 : 0;
      return move;
    }

    return { dir: new THREE.Vector3(), bypassSteer: false, inPosition: true };
  }

  update(dt) {
    if (!this.rig) return;

    const matchActive = this.isMatchActive();
    const lostBothLegs = this.combatState.limbs.legL.severed && this.combatState.limbs.legR.severed;
    const lostOneLeg   = this.combatState.limbs.legL.severed || this.combatState.limbs.legR.severed;

    if (!this.combatState.alive) {
      this.combatState.collapse = Math.min(1, this.combatState.collapse + dt * 2.6);
      this.rig.root.rotation.x = this.combatState.collapse * (Math.PI / 2);
      const floorY = this.environment ? this.environment.getFloorHeightAt(this.pos.x, this.pos.z, this.pos.y) : 0;
      this.rig.root.position.set(this.pos.x, floorY + this.combatState.collapse * 0.14, this.pos.z);

      this.bowSys.bowPivot.visible = false;
      this.bowSys.stringLine.visible = false;
      this.nockedArrow.visible = false;
      this.swordSys.swordPivot.visible = false;
      this.shotgunSys.shotgunPivot.visible = false;
      this.shotgunSys.muzzleFlash.visible = false;
      return;
    }

    if (this.shotgunCooldown > 0) this.shotgunCooldown = Math.max(0, this.shotgunCooldown - dt);
    if (this.shotgunFlashTimer > 0) this.shotgunFlashTimer = Math.max(0, this.shotgunFlashTimer - dt);
    updateShotgunFlash(this.shotgunSys, this.weaponType === 'shotgun' ? this.shotgunFlashTimer : 0);

    if (!matchActive) {
      if (this.weaponController) {
        this.weaponController.update({
          dt,
          weaponType: this.weaponType,
          isMoving: false,
          isRunning: false,
          isAiming: false,
          aimPoint: this.currentAimPoint,
          facingAngle: this.facingAngle,
          severedLimbs: this.combatState.limbs,
          alive: true
        });
      }
      this._updateBowStringAndNockedArrow(this.currentAimPoint);
      return;
    }

    const allFighters = this.getAllFighters();
    const playerPos = this.getPlayerPos ? this.getPlayerPos() : new THREE.Vector3(0, 0, 6);
    const target = this._findNearestOpponent(allFighters);

    const legSpeedMult = lostBothLegs ? 0.25 : (lostOneLeg ? 0.56 : 1.0);
    const inLastStand = this.isCommander && this.lastStandMode !== 'none';
    const commanderSpeedBonus = inLastStand ? 1.75 : (this.isCommander ? 1.12 : 1.0);
    const lostArms = (this.combatState.limbs.armL.severed ? 1 : 0) + (this.combatState.limbs.armR.severed ? 1 : 0);

    this.strafeFlipTimer -= dt;
    if (this.strafeFlipTimer <= 0) {
      this.strafeDir *= -1;
      this.strafeFlipTimer = 1.8 + Math.random() * 2.2;
    }

    const moveVec = new THREE.Vector3();
    let bypassObstacleSteer = false;
    let swingProgress = 0;

    const openingMove = inLastStand ? null : this._computeOpeningMove(dt, allFighters, playerPos);
    const targetClimbed = target?.pos.y > 1.0
      && this.environment?.getFloorHeightAt(target.pos.x, target.pos.z, target.pos.y) > 0.8;
    const wantsTower = !openingMove && this.team === 'B' && this.environment && target && this.hasWeapon()
      && (this.towerScout || targetClimbed);
    const positionOrder = inLastStand ? this._computeCommanderLastStandMove()
      : (wantsTower ? this._computeTowerMove() : null);
    if (!positionOrder) this.towerRoute = null;
    const travelingToCover = positionOrder && !positionOrder.inPosition;
    bypassObstacleSteer = Boolean(positionOrder?.bypassSteer && (travelingToCover || inLastStand || this.weaponType !== 'sword'));
    this._updateCrouch(dt, target, !openingMove && !travelingToCover && !lostBothLegs);
    const crouchOffset = this.crouchBlend * CROUCH_DROP;

    const formationPt = this._computeDynamicFormationPoint(allFighters, playerPos, target);
    const toFormation = new THREE.Vector3(formationPt.x - this.pos.x, 0, formationPt.z - this.pos.z);
    const formDist = toFormation.length();
    const formDir = formDist > 0.35 ? toFormation.clone().divideScalar(formDist) : new THREE.Vector3();

    let aimWorldYaw = this.facingAngle;

    if (openingMove) {
      moveVec.copy(openingMove);
    } else if (travelingToCover) {
      moveVec.copy(positionOrder.dir);
      this.aiState = 'strafe';
      this.drawElapsed = 0;
    } else if (target) {
      const toTargetFlat = new THREE.Vector3(target.pos.x - this.pos.x, 0, target.pos.z - this.pos.z);
      const distToTarget = toTargetFlat.length();
      const dirToTarget = distToTarget > 0.01 ? toTargetFlat.clone().divideScalar(distToTarget) : new THREE.Vector3(0, 0, 1);
      const perpRight = new THREE.Vector3(-dirToTarget.z, 0, dirToTarget.x);

      const eyePos = this.pos.clone().add(new THREE.Vector3(0, 1.48 - crouchOffset, 0));
      const targetChestPos = target.pos.clone().add(new THREE.Vector3(0, 1.32 - (target.crouchOffset ?? 0), 0));
      const hasLOS = !this.environment || this.environment.hasLineOfSight(eyePos, targetChestPos);
      const isRooftopSniper = inLastStand && this.lastStandMode === 'snipe_rooftop';
      const isHouseDefender = inLastStand && this.lastStandMode === 'hide_in_house';
      const holdRangedPosition = isRooftopSniper || isHouseDefender || (wantsTower && positionOrder.inPosition);

      if (this.aiState === 'stagger') {
        this.staggerTimer -= dt;
        if (this.staggerTimer <= 0) {
          this.aiState = this.weaponType === 'sword' ? 'chase' : 'strafe';
        }
      } else if (!this.hasWeapon()) {
        // Arm severed -> weapon dropped; evade/retreat around cover while teammates fight
        moveVec.addScaledVector(dirToTarget, -0.85).addScaledVector(perpRight, this.strafeDir * 0.75);
        this.drawElapsed = 0;
      } else if (this.weaponType === 'bow') {
        if (this.aiState === 'strafe') {
          this.fireCooldown -= dt;
          if (holdRangedPosition) {
            moveVec.copy(positionOrder.dir);
            if (hasLOS && this.fireCooldown <= 0) {
              this.aiState = 'aim';
              this.drawElapsed = 0;
              this.targetPart = this._chooseTargetBodyPart(target.combatState);
            }
          } else if (!hasLOS) {
            moveVec.addScaledVector(perpRight, this.strafeDir * 0.95).addScaledVector(dirToTarget, 0.5).addScaledVector(formDir, 0.55);
          } else if (this.fireCooldown <= 0) {
            this.aiState = 'aim';
            this.drawElapsed = 0;
            this.targetPart = this._chooseTargetBodyPart(target.combatState);
          } else {
            if (formDist > 1.2) moveVec.addScaledVector(formDir, 1.15);
            moveVec.addScaledVector(perpRight, this.strafeDir * 0.45);
          }
        } else if (this.aiState === 'aim') {
          if (!hasLOS) {
            this.aiState = 'strafe';
            this.drawElapsed = 0;
          } else {
            if (holdRangedPosition) moveVec.copy(positionOrder.dir);
            else if (formDist > 2.4) moveVec.addScaledVector(formDir, 0.45);
            else moveVec.addScaledVector(perpRight, this.strafeDir * 0.35);

            this.drawElapsed += dt;
            const neededDraw = AI_CONFIG.DRAW_DURATION * (isRooftopSniper ? 0.68 : (this.isCommander ? 0.85 : 1.0)) * (1 + lostArms * 0.35);
            if (this.drawElapsed >= neededDraw) {
              this.currentAimPoint.copy(this._getTargetPartWorldPoint(target, this.targetPart));
              this._fireAtTarget(this.currentAimPoint, isRooftopSniper);
              this.aiState = 'strafe';
              this.strafeDir *= -1;
              this.fireCooldown = THREE.MathUtils.lerp(AI_CONFIG.FIRE_COOLDOWN_MIN, AI_CONFIG.FIRE_COOLDOWN_MAX, Math.random()) *
                (isRooftopSniper ? 0.62 : (this.isCommander ? 0.82 : 1.0));
            }
          }
        }
      } else if (this.weaponType === 'shotgun') {
        if (holdRangedPosition) moveVec.copy(positionOrder.dir);
        else if (!hasLOS) moveVec.addScaledVector(perpRight, this.strafeDir).addScaledVector(dirToTarget, 0.65);
        else {
          if (formDist > 1.3) moveVec.addScaledVector(formDir, 1.0);
          moveVec.addScaledVector(perpRight, this.strafeDir * 0.45);
        }

        if (hasLOS && distToTarget < 24 && this.shotgunCooldown <= 0) {
          this.targetPart = this._chooseTargetBodyPart(target.combatState);
          this.currentAimPoint.copy(this._getTargetPartWorldPoint(target, this.targetPart));
          this._fireShotgunAtTarget(this.currentAimPoint, allFighters);
          this.shotgunCooldown = SHOTGUN_CONFIG.COOLDOWN * (this.isCommander ? 1.45 : 1.85);
        }
      } else {
        if (this.meleeCooldown > 0) this.meleeCooldown = Math.max(0, this.meleeCooldown - dt);

        if (this.aiState === 'swing') {
          const totalDur = SWORD_CONFIG.SWING_DURATION * (1 + lostArms * 0.25);
          this.swingTimer = Math.max(0, this.swingTimer - dt);
          swingProgress = 1 - (this.swingTimer / totalDur);

          if (!this.swingHasHit && swingProgress >= SWORD_CONFIG.HIT_WINDOW_START && swingProgress <= SWORD_CONFIG.HIT_WINDOW_END) {
            const opponents = allFighters.filter(f => f.team !== this.team && f.combatState.alive);
            const landed = this.combat.performMeleeStrike({
              attacker: this.getTargetDescriptor(),
              aimRay: null,
              preferredLimbId: this.targetPart,
              opponents,
              environment: this.environment
            });
            if (landed) this.swingHasHit = true;
          }

          if (this.swingTimer <= 0) {
            this.aiState = 'chase';
            this.meleeCooldown = THREE.MathUtils.lerp(AI_CONFIG.MELEE_COOLDOWN_MIN, AI_CONFIG.MELEE_COOLDOWN_MAX, Math.random()) *
              (this.isCommander ? 0.8 : 1.0);
            this.strafeDir *= -1;
          }
        } else if (this.aiState === 'windup') {
          this.windupElapsed += dt;
          const neededWindup = AI_CONFIG.MELEE_WINDUP_DURATION * (this.isCommander ? 0.85 : 1.0) * (1 + lostArms * 0.25);
          if (distToTarget > SWORD_CONFIG.REACH + 0.85 || !hasLOS) {
            this.aiState = 'chase';
            this.windupElapsed = 0;
          } else if (this.windupElapsed >= neededWindup) {
            this.aiState = 'swing';
            this.swingTimer = SWORD_CONFIG.SWING_DURATION * (1 + lostArms * 0.25);
            this.swingCombo++;
            this.swingHasHit = false;
            this.audio.playSwordSwing(true);
            if (this.weaponController) this.weaponController.triggerRecoil(0.3);
          }
        } else {
          if (distToTarget <= AI_CONFIG.MELEE_ENGAGE_DIST && hasLOS && this.meleeCooldown <= 0) {
            this.aiState = 'windup';
            this.windupElapsed = 0;
            this.targetPart = this._chooseTargetBodyPart(target.combatState);
          } else if (isHouseDefender && distToTarget > 4.0) {
            moveVec.copy(positionOrder.dir);
          } else if (distToTarget <= AI_CONFIG.MELEE_ENGAGE_DIST + 0.65 && hasLOS) {
            moveVec.addScaledVector(perpRight, this.strafeDir);
          } else {
            moveVec.addScaledVector(formDir, formDist > 1.5 ? 0.9 : 0.2).addScaledVector(dirToTarget, 0.85);
          }
        }
      }

      const desiredAim = this._getTargetPartWorldPoint(target, this.targetPart);
      this.currentAimPoint.lerp(desiredAim, Math.min(1, 10 * dt));
      const toAim = this.currentAimPoint.clone().sub(eyePos);
      if (toAim.lengthSq() > 0.01) {
        aimWorldYaw = Math.atan2(toAim.x, toAim.z);
      }
    } else {
      this.aiState = 'strafe';
      this.drawElapsed = 0;
      if (this.team === 'A' && formDist > 1.0) moveVec.addScaledVector(formDir, 1.0);
    }

    const separation = this._computeCrowdSeparation(allFighters);
    if (!bypassObstacleSteer && !(openingMove && this.isCommander)) moveVec.add(separation);

    const desiredVel = new THREE.Vector3();
    if (moveVec.lengthSq() > 0.01 && this.aiState !== 'stagger') {
      const steered = bypassObstacleSteer ? moveVec.clone().normalize() : this._steerAroundCover(moveVec);
      const baseSpeed = this.weaponType === 'sword'
        ? AI_CONFIG.MELEE_CHASE_SPEED
        : (this.aiState === 'aim' ? AI_CONFIG.AIM_STRAFE_SPEED : AI_CONFIG.STRAFE_SPEED);
      const stanceSpeed = THREE.MathUtils.lerp(1, CROUCH_SPEED_MULTIPLIER, this.crouchBlend);
      const rampSpacing = bypassObstacleSteer && travelingToCover && wantsTower
        ? THREE.MathUtils.clamp(1 + separation.dot(steered), 0.4, 1)
        : 1;
      desiredVel.copy(steered).multiplyScalar(baseSpeed * legSpeedMult * commanderSpeedBonus * stanceSpeed * rampSpacing);
    }

    this.smoothVel.lerp(desiredVel, Math.min(1, 9 * dt));
    const speedMag = this.smoothVel.length();
    const isMoving = speedMag > 0.25;
    const isRunning = speedMag > 3.2;

    if (speedMag > 0.02) {
      this.pos.addScaledVector(this.smoothVel, dt);
      if (this.environment) {
        const targetFloorY = this.environment.getFloorHeightAt(this.pos.x, this.pos.z, this.pos.y);
        this.pos.y = THREE.MathUtils.lerp(this.pos.y, targetFloorY, Math.min(1, 18 * dt));
        this.environment.resolveCharacterCollision(this.pos, 0.42, 1.75 - crouchOffset);
      }
    }

    const hasWep = this.hasWeapon();
    const isAimingNow = hasWep && ((this.weaponType === 'bow' && this.aiState === 'aim') || this.weaponType === 'shotgun') &&
      !!target && !openingMove && !travelingToCover;
    const targetDraw = (hasWep && this.weaponType === 'bow' && isAimingNow)
      ? Math.min(1, this.drawElapsed / AI_CONFIG.DRAW_DURATION)
      : 0;
    this.bowDrawAmount = THREE.MathUtils.damp(this.bowDrawAmount, targetDraw, 12, dt);

    const archeryStanceOffset = (hasWep && this.weaponType === 'bow' && (isAimingNow || this.bowDrawAmount > 0.08))
      ? -0.96
      : 0;

    const desiredFacing = ((openingMove || travelingToCover) && isMoving)
      ? Math.atan2(this.smoothVel.x, this.smoothVel.z)
      : (target ? (aimWorldYaw + archeryStanceOffset) : (isMoving ? Math.atan2(this.smoothVel.x, this.smoothVel.z) : this.facingAngle));

    let diff = desiredFacing - this.facingAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.facingAngle += diff * Math.min(1, 11 * dt);
    this.rig.root.rotation.set(0, this.facingAngle, 0);

    // Expressive AI walk/sprint leg cycle + hip bob
    if (isMoving && !lostBothLegs) {
      this.gaitPhase += dt * (speedMag * 3.4);
      const t = this.gaitPhase;
      const amp = isRunning ? 0.88 : 0.60;
      const kneeAmp = isRunning ? 1.24 : 0.86;
      const footAmp = isRunning ? 0.42 : 0.25;
      const bobY = Math.abs(Math.sin(t)) * (isRunning ? 0.055 : 0.032);

      this.rig.root.position.set(this.pos.x, this.pos.y + bobY, this.pos.z);
      setJointPose(this.rig, 'hips',   0, 0, Math.sin(t) * (isRunning ? 0.12 : 0.07));
      for (const [side, phase] of [['L', t], ['R', t + Math.PI]]) {
        setLegPose(this.rig, side, -Math.sin(phase) * amp,
          Math.max(0, Math.sin(phase + 0.65)) * kneeAmp, Math.cos(phase) * footAmp, this.crouchBlend);
      }
    } else {
      this.rig.root.position.set(this.pos.x, this.pos.y + (lostBothLegs ? -0.42 : 0), this.pos.z);
      setJointPose(this.rig, 'hips',   0, 0, 0);
      setLegPose(this.rig, 'L', 0, 0, 0, this.crouchBlend);
      setLegPose(this.rig, 'R', 0, 0, 0, this.crouchBlend);
    }

    // Two-Bone Arm IK + Weapon Socket Sync + Finger Grip + Locomotion/Aim/Recoil Blending
    if (this.weaponController) {
      this.weaponController.swayPhase = this.gaitPhase;
      this.weaponController.update({
        dt,
        weaponType: this.weaponType,
        isMoving,
        isRunning,
        isAiming: isAimingNow,
        isBlocking: false,
        drawAmount: hasWep ? this.bowDrawAmount : 0,
        swingProgress,
        swingCombo: this.swingCombo,
        aimPoint: this.currentAimPoint,
        facingAngle: this.facingAngle,
        severedLimbs: this.combatState.limbs,
        hasWeapon: hasWep,
        alive: this.combatState.alive
      });
    }

    this._updateBowStringAndNockedArrow(this.currentAimPoint);
  }
}
