import * as THREE from 'three';
import { MAX_HP, DAMAGE, LIMB_CONFIG, SWORD_CONFIG, SHOTGUN_CONFIG, TEAM_COLORS } from './config.js?v=12';
import { createArrowMesh, createBowSystem, createSwordSystem, createShotgunSystem } from './weapons.js?v=12';
import {
  showEventBanner,
  flashDamageVignette,
  flashCrosshairHit
} from './hud.js?v=12';

const MAX_BLOOD_PARTICLES = 420;
const MAX_BLOOD_POOLS = 120;
const MAX_ACTIVE_WOUNDS = 36;

export function createCombatantState(maxHp = MAX_HP) {
  const limbs = {};
  for (const cfg of LIMB_CONFIG) {
    limbs[cfg.id] = { hits: 0, severed: false };
  }
  return {
    hp: maxHp,
    maxHp,
    alive: true,
    deathReason: '',
    collapse: 0,
    weaponDropped: false,
    limbs
  };
}

export class CombatSystem {
  constructor(scene, audio, onStateChanged, onFighterDecapitated, canCommanderDie) {
    this.scene = scene;
    this.audio = audio;
    this.onStateChanged = onStateChanged;
    this.onFighterDecapitated = onFighterDecapitated;
    this.canCommanderDie = canCommanderDie || (() => true);

    this.activeArrows = [];
    this.bloodParticles = [];
    this.bloodPools = [];
    this.activeWounds = [];
    this.severedLimbs = [];
    this.droppedWeapons = [];
    this.shotgunEffects = [];
    this.shotgunSmokeTexture = null;

    // Realistic stretched teardrop blood geometry & glossy dark/arterial crimson materials
    this.bloodDropGeo = new THREE.SphereGeometry(0.018, 6, 5);
    this.bloodDropGeo.scale(0.65, 0.65, 1.9);

    this.bloodArterialMat = new THREE.MeshStandardMaterial({
      color: 0xa80b0b,
      roughness: 0.16,
      metalness: 0.1
    });
    this.bloodDarkMat = new THREE.MeshStandardMaterial({
      color: 0x5c0000,
      roughness: 0.14,
      metalness: 0.12
    });
    this.bloodPoolMat = new THREE.MeshStandardMaterial({
      color: 0x520000,
      roughness: 0.12,
      metalness: 0.14,
      transparent: true,
      opacity: 0.92,
      depthWrite: false
    });
  }

  clearAll() {
    for (const a of this.activeArrows) {
      if (a.mesh.parent) a.mesh.parent.remove(a.mesh);
    }
    this.activeArrows.length = 0;

    for (const b of this.bloodParticles) {
      this.scene.remove(b.mesh);
    }
    this.bloodParticles.length = 0;

    for (const p of this.bloodPools) {
      this.scene.remove(p.mesh);
    }
    this.bloodPools.length = 0;

    this.activeWounds.length = 0;

    for (const s of this.severedLimbs) {
      this.scene.remove(s.mesh);
    }
    this.severedLimbs.length = 0;

    for (const w of this.droppedWeapons) {
      this.scene.remove(w.mesh);
    }
    this.droppedWeapons.length = 0;

    for (const effect of this.shotgunEffects) this._removeShotgunEffect(effect);
    this.shotgunEffects.length = 0;
  }

  spawnArrow({ ownerId, ownerTeam, isPlayer = false, spawnPos, launchDir, speed }) {
    const fletchColor = isPlayer ? 0xd32f2f : (TEAM_COLORS[ownerTeam]?.fletch ?? 0xffab00);
    const arrow = createArrowMesh(fletchColor);
    arrow.position.copy(spawnPos);
    arrow.up.set(0, 1, 0);
    arrow.lookAt(spawnPos.clone().add(launchDir));
    this.scene.add(arrow);

    this.activeArrows.push({
      ownerId,
      ownerTeam,
      isPlayer,
      mesh: arrow,
      vel: launchDir.clone().normalize().multiplyScalar(speed),
      stuck: false,
      life: 6.0
    });

    this.audio.playBowTwang(!isPlayer);
  }

  /**
   * Spawns a physical tumbling weapon prop when an arm is severed so the weapon visibly falls to the floor.
   */
  spawnDroppedWeapon({ weaponType, team, worldPos, worldQuat, impulseDir }) {
    const palette = TEAM_COLORS[team] || TEAM_COLORS.A;
    let mesh = null;

    if (weaponType === 'shotgun') {
      const tmp = createShotgunSystem(this.scene, palette.accent);
      mesh = tmp.shotgunPivot;
    } else if (weaponType === 'sword') {
      const tmp = createSwordSystem(this.scene, palette.bladeTint, palette.guardColor);
      mesh = tmp.swordPivot;
    } else {
      const tmp = createBowSystem(this.scene, palette.bowStave);
      if (tmp.topStringMesh) this.scene.remove(tmp.topStringMesh);
      if (tmp.botStringMesh) this.scene.remove(tmp.botStringMesh);
      mesh = tmp.bowPivot;
    }

    mesh.position.copy(worldPos);
    if (worldQuat) mesh.quaternion.copy(worldQuat);
    mesh.visible = true;

    const vel = new THREE.Vector3(
      (impulseDir?.x || 0) * 1.4 + (Math.random() - 0.5) * 1.3,
      1.6 + Math.random() * 0.8,
      (impulseDir?.z || 0) * 1.4 + (Math.random() - 0.5) * 1.3
    );

    this.droppedWeapons.push({
      mesh,
      vel,
      angVel: new THREE.Vector3(
        (Math.random() - 0.5) * 8,
        (Math.random() - 0.5) * 6,
        (Math.random() - 0.5) * 8
      ),
      settled: false,
      bounces: 0
    });
  }

  /**
   * Attaches a persistent, pulsing bleeding wound directly to a character's struck bone/torso.
   * Moves with the animated character and leaves realistic arterial spurts + blood drip trails!
   */
  attachBleedingWound({ anchorObj, worldHitPos, normalDir, victimState, intensity = 1.0, duration = 12.0 }) {
    if (!anchorObj) return;
    if (this.activeWounds.length >= MAX_ACTIVE_WOUNDS) {
      this.activeWounds.shift();
    }
    anchorObj.updateMatrixWorld(true);
    const localPos = anchorObj.worldToLocal(worldHitPos.clone());
    const localNormal = normalDir.clone().normalize();
    const qInv = new THREE.Quaternion();
    anchorObj.getWorldQuaternion(qInv).invert();
    localNormal.applyQuaternion(qInv).normalize();

    this.activeWounds.push({
      anchorObj,
      localPos,
      localNormal,
      victimState,
      intensity,
      remaining: duration,
      dripCooldown: 0.04,
      pulsePhase: Math.random() * Math.PI * 2
    });
  }

  _spawnShotgunEffect(muzzlePos, impactPoint, direction, coverHit, envMeshes) {
    const points = [muzzlePos, impactPoint];
    const distance = muzzlePos.distanceTo(impactPoint);
    const reference = Math.abs(direction.y) > 0.98 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(direction, reference).normalize();
    const up = new THREE.Vector3().crossVectors(right, direction);
    const raycaster = new THREE.Raycaster();
    const maxSpread = Math.min(0.8, 0.08 + distance * 0.028);
    for (let i = 1; i < SHOTGUN_CONFIG.PELLETS_VISUAL; i++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.sqrt(Math.random()) * maxSpread;
      const endpoint = impactPoint.clone()
        .addScaledVector(right, Math.cos(angle) * radius)
        .addScaledVector(up, Math.sin(angle) * radius);
      const offset = endpoint.clone().sub(muzzlePos);
      raycaster.set(muzzlePos, offset.clone().normalize());
      raycaster.far = offset.length();
      const [hit] = raycaster.intersectObjects(envMeshes, false);
      points.push(muzzlePos, hit?.point ?? endpoint);
    }
    if (coverHit?.face) {
      const normal = coverHit.face.normal.clone().transformDirection(coverHit.object.matrixWorld);
      const contact = coverHit.point.clone().addScaledVector(normal, 0.015);
      for (let i = 0; i < 6; i++) {
        const deflection = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.36, Math.random() - 0.5);
        points.push(contact, contact.clone().addScaledVector(normal, 0.12).addScaledVector(deflection, 0.46));
      }
    }

    const tracers = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({
      color: 0xffd396,
      transparent: true,
      opacity: 0.8,
      depthWrite: false
    }));
    if (!this.shotgunSmokeTexture) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext('2d');
      const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      gradient.addColorStop(0, 'rgba(255, 255, 255, 0.86)');
      gradient.addColorStop(0.45, 'rgba(255, 255, 255, 0.35)');
      gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 64, 64);
      this.shotgunSmokeTexture = new THREE.CanvasTexture(canvas);
    }
    const smoke = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.shotgunSmokeTexture, color: 0xc8bfb1, transparent: true, opacity: 0.58, depthWrite: false
    }));
    smoke.position.copy(muzzlePos).addScaledVector(direction, Math.min(0.13, distance));
    smoke.scale.set(0.26, 0.19, 1);
    this.scene.add(tracers, smoke);
    this.shotgunEffects.push({ tracers, smoke, direction, age: 0 });
  }

  _removeShotgunEffect({ tracers, smoke }) {
    this.scene.remove(tracers, smoke);
    tracers.geometry.dispose();
    tracers.material.dispose();
    smoke.material.dispose();
  }

  fireShotgunBlast({ attacker, muzzlePos, aimRay, opponents, environment }) {
    this.audio.playShotgunBlast(!attacker.isPlayer);

    const envMeshes = environment ? environment.colliderMeshes : [];
    const fighterById = new Map();
    const allEnemyBoxes = [];
    for (const op of opponents) {
      fighterById.set(op.id, op);
      if (op.hitboxes && op.hitboxes.length > 0) {
        allEnemyBoxes.push(...op.hitboxes);
      }
    }

    const raycaster = new THREE.Raycaster(aimRay.origin, aimRay.direction, 0.1, SHOTGUN_CONFIG.MAX_RANGE);
    const envHits = envMeshes.length > 0 ? raycaster.intersectObjects(envMeshes, false) : [];
    const envHit = envHits.length > 0 ? envHits[0] : null;

    let charHit = null;
    let hitVictim = null;
    if (allEnemyBoxes.length > 0) {
      const hits = raycaster.intersectObjects(allEnemyBoxes, false);
      for (const h of hits) {
        const lid = h.object.userData.limbId;
        const vic = fighterById.get(h.object.userData.fighterId);
        if (vic && lid && !vic.combatState.limbs[lid]?.severed) {
          charHit = h;
          hitVictim = vic;
          break;
        }
      }
    }

    const impactPoint = new THREE.Vector3();
    let hitTarget = false;

    if (charHit && hitVictim && (!envHit || charHit.distance <= envHit.distance)) {
      impactPoint.copy(charHit.point);
      hitTarget = true;
    } else if (envHit) {
      impactPoint.copy(envHit.point);
    } else {
      aimRay.at(SHOTGUN_CONFIG.MAX_RANGE, impactPoint);
    }

    const blastDir = impactPoint.clone().sub(muzzlePos).normalize();
    if (blastDir.lengthSq() === 0) blastDir.copy(aimRay.direction);
    let coverHit = hitTarget ? null : envHit;
    if (!aimRay.origin.equals(muzzlePos)) {
      // The shoulder camera selects the target, but nearby cover can still block the barrel.
      raycaster.set(muzzlePos, blastDir);
      raycaster.near = 0;
      raycaster.far = Math.max(0, muzzlePos.distanceTo(impactPoint) - 0.002);
      const [blockedAtMuzzle] = raycaster.intersectObjects(envMeshes, false);
      if (blockedAtMuzzle) {
        impactPoint.copy(blockedAtMuzzle.point);
        coverHit = blockedAtMuzzle;
        hitTarget = false;
      }
    }
    this._spawnShotgunEffect(muzzlePos, impactPoint, blastDir, coverHit, envMeshes);

    if (hitTarget && charHit && hitVictim) {
      this.registerHit({
        attackerIsPlayer: attacker.isPlayer,
        victim: hitVictim,
        limbId: charHit.object.userData.limbId,
        hitPoint: impactPoint,
        arrowDir: blastDir,
        hitWeapon: 'shotgun'
      });
      return true;
    }
    return false;
  }

  /**
   * Realistic multi-size arterial blood spray (fine mist + heavy arcing droplets).
   */
  spawnBloodBurst(worldPos, impactDir, count = 26, speedScale = 1.0, dropletScale = 1.0) {
    const allowed = Math.min(count, Math.max(6, MAX_BLOOD_PARTICLES - this.bloodParticles.length));
    for (let i = 0; i < allowed; i++) {
      const isFineMist = Math.random() < 0.45;
      const mat = Math.random() < 0.55 ? this.bloodArterialMat : this.bloodDarkMat;
      const drop = new THREE.Mesh(this.bloodDropGeo, mat);
      drop.position.copy(worldPos);
      const s = (isFineMist ? (0.38 + Math.random() * 0.45) : (0.75 + Math.random() * 0.95)) * dropletScale;
      drop.scale.setScalar(s);

      const cone = isFineMist ? 3.8 : 2.3;
      const spread = new THREE.Vector3(
        (Math.random() - 0.5) * cone,
        Math.random() * 2.4 + 0.35,
        (Math.random() - 0.5) * cone
      );
      const vel = impactDir.clone()
        .multiplyScalar((1.6 + Math.random() * 3.4) * speedScale * (isFineMist ? 1.25 : 0.85))
        .add(spread);

      drop.lookAt(worldPos.clone().add(vel));
      this.scene.add(drop);
      this.bloodParticles.push({ mesh: drop, vel, life: 2.0 + Math.random() * 0.7 });
    }
  }

  /**
   * Spawns a glossy wet blood pool that realistically spreads outward over ~1.2s.
   */
  spawnBloodPool(x, z, targetRadius = 0.25, y = 0.006) {
    if (this.bloodPools.length >= MAX_BLOOD_POOLS) {
      const oldest = this.bloodPools.shift();
      this.scene.remove(oldest.mesh);
    }
    const pool = new THREE.Mesh(new THREE.CircleGeometry(1, 14), this.bloodPoolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(x, y, z);
    const startR = targetRadius * 0.32;
    pool.scale.setScalar(startR);
    this.scene.add(pool);
    this.bloodPools.push({ mesh: pool, currentR: startR, targetR: targetRadius });
  }

  performMeleeStrike({ attacker, aimRay = null, preferredLimbId = null, opponents, environment }) {
    const attackerEye = attacker.pos.clone().add(new THREE.Vector3(0, 1.25 - (attacker.crouchOffset ?? 0), 0));

    const candidates = opponents.filter(v => {
      if (!v || !v.combatState.alive) return false;
      if (attacker.pos.distanceTo(v.pos) > SWORD_CONFIG.REACH + 0.45) return false;
      const vCenter = v.pos.clone().add(new THREE.Vector3(0, 1.15 - (v.crouchOffset ?? 0), 0));
      if (environment && !environment.hasLineOfSight(attackerEye, vCenter)) return false;
      return true;
    });

    if (candidates.length === 0) return false;

    let chosenVictim = null;
    let chosenLimb = null;
    const hitPoint = new THREE.Vector3();

    if (attacker.isPlayer && aimRay) {
      const allEnemyBoxes = candidates.flatMap(v => v.hitboxes);
      const raycaster = new THREE.Raycaster(aimRay.origin, aimRay.direction, 0.1, 14);
      const hits = raycaster.intersectObjects(allEnemyBoxes, false);
      const validHit = hits.find(h => {
        const lid = h.object.userData.limbId;
        const fid = h.object.userData.fighterId;
        const vic = candidates.find(c => c.id === fid);
        if (!vic || !lid || vic.combatState.limbs[lid]?.severed) return false;
        return h.point.distanceTo(attackerEye) <= SWORD_CONFIG.REACH + 0.65;
      });

      if (validHit) {
        chosenVictim = candidates.find(c => c.id === validHit.object.userData.fighterId);
        chosenLimb = validHit.object.userData.limbId;
        hitPoint.copy(validHit.point);
      } else {
        let bestDist = Infinity;
        for (const vic of candidates) {
          for (const hb of vic.hitboxes) {
            const lid = hb.userData.limbId;
            if (!lid || vic.combatState.limbs[lid]?.severed) continue;
            const boxPos = new THREE.Vector3();
            hb.getWorldPosition(boxPos);
            if (boxPos.distanceTo(attackerEye) > SWORD_CONFIG.REACH + 0.6) continue;
            const rayDist = aimRay.distanceToPoint(boxPos);
            if (rayDist < bestDist) {
              bestDist = rayDist;
              chosenVictim = vic;
              chosenLimb = lid;
              hitPoint.copy(boxPos);
            }
          }
        }
      }
    } else {
      candidates.sort((a, b) => attacker.pos.distanceTo(a.pos) - attacker.pos.distanceTo(b.pos));
      chosenVictim = candidates[0];
      chosenLimb = (preferredLimbId && !chosenVictim.combatState.limbs[preferredLimbId]?.severed)
        ? preferredLimbId
        : 'torso';
      const targetBox = chosenVictim.hitboxes.find(h => h.userData.limbId === chosenLimb);
      if (targetBox) targetBox.getWorldPosition(hitPoint);
      else hitPoint.copy(chosenVictim.pos).add(new THREE.Vector3(0, 1.2 - (chosenVictim.crouchOffset ?? 0), 0));
    }

    if (!chosenVictim || !chosenLimb) return false;

    if (chosenVictim.isBlocking) {
      const victimForward = new THREE.Vector3(Math.sin(chosenVictim.facingAngle), 0, Math.cos(chosenVictim.facingAngle));
      const toAttacker = attacker.pos.clone().sub(chosenVictim.pos);
      toAttacker.y = 0;
      if (toAttacker.lengthSq() > 0.001 && victimForward.dot(toAttacker.normalize()) > -0.1) {
        this.audio.playSwordBlock();
        if (chosenVictim.isPlayer || attacker.isPlayer) {
          showEventBanner(chosenVictim.isPlayer ? 'SWORD STRIKE BLOCKED!' : `${chosenVictim.name.toUpperCase()} BLOCKED!`);
        }
        return true;
      }
    }

    const strikeDir = hitPoint.clone().sub(attackerEye).normalize();
    this.registerHit({
      attackerIsPlayer: attacker.isPlayer,
      victim: chosenVictim,
      limbId: chosenLimb,
      hitPoint,
      arrowDir: strikeDir,
      hitWeapon: 'sword'
    });
    return true;
  }

  registerHit({ attackerIsPlayer = false, victim, limbId, hitPoint, arrowDir, hitWeapon = 'arrow' }) {
    const victimState = victim.combatState;
    const isPlayerVictim = victim.isPlayer;
    const isShotgun = hitWeapon === 'shotgun';
    const isSword = hitWeapon === 'sword';

    if (attackerIsPlayer && !isPlayerVictim) {
      flashCrosshairHit();
    }

    // Attach realistic ongoing bleeding wound directly to the struck bone/torso!
    const cfgForWound = LIMB_CONFIG.find(c => c.id === limbId);
    const woundAnchor = (cfgForWound && victim.rig?.bones?.[cfgForWound.boneKey])
      ? victim.rig.bones[cfgForWound.boneKey]
      : (victim.rig?.bones?.chest || victim.rig?.wrapper);

    if (woundAnchor) {
      // Bleed outward from entry wound (-arrowDir + upward slight arc)
      const bleedNormal = arrowDir.clone().negate().add(new THREE.Vector3(0, 0.25, 0)).normalize();
      this.attachBleedingWound({
        anchorObj: woundAnchor,
        worldHitPos: hitPoint,
        normalDir: bleedNormal,
        victimState,
        intensity: isShotgun ? 2.2 : 1.15,
        duration: isShotgun ? 16.0 : 12.0
      });
    }

    if (isShotgun) {
      this.spawnBloodBurst(hitPoint, arrowDir, SHOTGUN_CONFIG.BLOOD_COUNT, 1.85, 1.45);
      const baseFloorY = Math.max(0.006, victim.pos.y + 0.006);
      for (let i = 0; i < SHOTGUN_CONFIG.EXTRA_BLOOD_POOLS; i++) {
        this.spawnBloodPool(
          hitPoint.x + (Math.random() - 0.5) * 1.1,
          hitPoint.z + (Math.random() - 0.5) * 1.1,
          0.35 + Math.random() * 0.35,
          baseFloorY
        );
      }
    }

    if (!victimState.alive) {
      if (!isShotgun) this.spawnBloodBurst(hitPoint, arrowDir, 12, 0.7);
      return;
    }

    const wasAlive = victimState.alive;
    let isSevere = isShotgun;
    let bannerMsg = '';

    const commanderProtected = Boolean(victim.isCommander && !this.canCommanderDie());

    if (limbId === 'torso') {
      const dmg = isShotgun ? DAMAGE.SHOTGUN_TORSO : (isSword ? DAMAGE.SWORD_TORSO : DAMAGE.TORSO);
      victimState.hp = Math.max(0, victimState.hp - dmg);
      if (!isShotgun) this.spawnBloodBurst(hitPoint, arrowDir, 28, 1.0);
      if (isPlayerVictim) {
        bannerMsg = 'YOUR TORSO HIT! (BLEEDING)';
      } else if (commanderProtected && victimState.hp === 0) {
        bannerMsg = 'COMMANDER AT 0 HP — KILL ALL SCOUTS FIRST!';
      } else if (attackerIsPlayer) {
        bannerMsg = `${victim.name.toUpperCase()} TORSO HIT${isShotgun ? ' — SHOTGUN BLAST!' : ' (BLEEDING)'}`;
      }
    } else {
      const st = victimState.limbs[limbId];
      if (!st || st.severed) {
        victimState.hp = Math.max(0, victimState.hp - (isShotgun ? 22 : 8));
        if (!isShotgun) this.spawnBloodBurst(hitPoint, arrowDir, 16, 0.85);
      } else {
        const cfg = LIMB_CONFIG.find(c => c.id === limbId);
        const hitsNeeded = cfg?.hitsToSever ?? DAMAGE.DEFAULT_HITS_TO_SEVER;
        const bone = cfg ? victim.rig.bones[cfg.boneKey] : null;

        if (cfg.id === 'head' && commanderProtected && st.hits + 1 >= hitsNeeded) {
          st.hits = hitsNeeded - 1;
          victimState.hp = Math.max(0, victimState.hp - (isShotgun ? DAMAGE.SHOTGUN_LIMB_HIT : DAMAGE.LIMB_HIT));
          if (!isShotgun) this.spawnBloodBurst(hitPoint, arrowDir, 40, 1.3);
          bannerMsg = 'COMMANDER INVULNERABLE — KILL ALL SCOUTS FIRST!';
        } else {
          st.hits++;
          if (st.hits < hitsNeeded) {
            const dmg = isShotgun ? DAMAGE.SHOTGUN_LIMB_HIT : (isSword ? DAMAGE.SWORD_LIMB_HIT : DAMAGE.LIMB_HIT);
            victimState.hp = Math.max(0, victimState.hp - dmg);
            if (!isShotgun) {
              this.spawnBloodBurst(hitPoint, arrowDir, st.hits === 1 ? 28 : 44, st.hits === 1 ? 1.0 : 1.3);
            }
            if (isPlayerVictim) {
              bannerMsg = `YOUR ${cfg.label.toUpperCase()} HIT (${st.hits}/${hitsNeeded})`;
            } else if (attackerIsPlayer) {
              bannerMsg = `${victim.name.toUpperCase()} ${cfg.label.toUpperCase()} HIT (${st.hits}/${hitsNeeded})`;
            }
          } else {
            st.severed = true;
            isSevere = true;

            const stumpWorldPos = hitPoint.clone();
            if (bone) {
              bone.getWorldPosition(stumpWorldPos);
              bone.scale.setScalar(0.0001);
            }

            // Attach heavy arterial spurting stump wound onto parent bone so stump keeps bleeding!
            const stumpAnchor = bone?.parent || victim.rig?.bones?.chest || victim.rig?.wrapper;
            if (stumpAnchor) {
              this.attachBleedingWound({
                anchorObj: stumpAnchor,
                worldHitPos: stumpWorldPos,
                normalDir: new THREE.Vector3(arrowDir.x, 0.5, arrowDir.z).normalize(),
                victimState,
                intensity: 2.5,
                duration: 20.0
              });
            }

            this.spawnBloodBurst(stumpWorldPos, arrowDir, isShotgun ? 115 : 75, isShotgun ? 1.85 : 1.5, isShotgun ? 1.35 : 1.1);
            this.spawnBloodPool(stumpWorldPos.x, stumpWorldPos.z, isShotgun ? 0.85 : 0.62, Math.max(0.006, victim.pos.y + 0.006));

            const chunkGeo = cfg.id === 'head'
              ? new THREE.SphereGeometry(0.13, 12, 12)
              : new THREE.CapsuleGeometry(0.065, 0.42, 6, 10);
            const chunkMat = new THREE.MeshStandardMaterial({ color: 0xd7a88c, roughness: 0.65 });
            const detached = new THREE.Mesh(chunkGeo, chunkMat);
            detached.position.copy(stumpWorldPos);
            detached.castShadow = true;
            this.scene.add(detached);

            this.severedLimbs.push({
              mesh: detached,
              vel: arrowDir.clone().multiplyScalar(isShotgun ? 6.2 : 4.0).add(
                new THREE.Vector3((Math.random() - 0.5) * 2.4, 3.8, (Math.random() - 0.5) * 2.4)
              ),
              angVel: new THREE.Vector3(Math.random() * 12, Math.random() * 12, Math.random() * 12),
              bleedTimer: isShotgun ? 2.4 : 1.6
            });

            if (cfg.id === 'head') {
              victimState.hp = 0;
              victimState.alive = false;
              victimState.deathReason = 'decapitated';
              bannerMsg = isPlayerVictim
                ? 'YOUR HEAD WAS CHOPPED OFF! (ALLIES STILL FIGHTING)'
                : `${victim.name.toUpperCase()} DECAPITATED!`;
            } else {
              victimState.hp = Math.max(0, victimState.hp - DAMAGE.LIMB_SEVER);

              // NEW RULE: When EITHER arm breaks down -> drop weapon immediately!
              // When a leg breaks down -> keep weapon and keep firing!
              if ((cfg.id === 'armL' || cfg.id === 'armR') && !victimState.weaponDropped) {
                victimState.weaponDropped = true;
                if (victim.onArmSevered) victim.onArmSevered(arrowDir);
                bannerMsg = isPlayerVictim
                  ? `YOUR ${cfg.label.toUpperCase()} SEVERED — WEAPON DROPPED!`
                  : `${victim.name.toUpperCase()} ${cfg.label.toUpperCase()} SEVERED — DROPPED WEAPON!`;
              } else if (isPlayerVictim || attackerIsPlayer) {
                const legNote = (cfg.id === 'legL' || cfg.id === 'legR') ? ' (CAN STILL FIRE!)' : '';
                bannerMsg = isPlayerVictim
                  ? `YOUR ${cfg.label.toUpperCase()} CHOPPED OFF!${legNote}`
                  : `${victim.name.toUpperCase()} ${cfg.label.toUpperCase()} CHOPPED OFF!`;
              }
            }
          }
        }
      }
    }

    if (bannerMsg) showEventBanner(bannerMsg);

    if (isPlayerVictim) {
      flashDamageVignette(isSevere || !victimState.alive);
      this.audio.playPlayerImpact(isSevere || !victimState.alive);
    } else if (victim.team === 'B' && (attackerIsPlayer || !victimState.alive)) {
      this.audio.triggerHitReaction({
        isSevere,
        hitWeapon,
        speaker: victim.name
      });
    }

    if (victim.onHit) victim.onHit(limbId, isSevere);
    if (wasAlive && !victimState.alive) {
      if (victim.onDeath) victim.onDeath(victimState.deathReason);
      if (this.onFighterDecapitated) this.onFighterDecapitated(victim);
    }
    if (this.onStateChanged) this.onStateChanged();
  }

  update(dt, allFighters, environment) {
    const raycaster = new THREE.Raycaster();
    const envMeshes = environment ? environment.colliderMeshes : [];

    // 1. Brief pellet streaks and dissipating muzzle smoke
    for (let i = this.shotgunEffects.length - 1; i >= 0; i--) {
      const effect = this.shotgunEffects[i];
      effect.age += dt;
      if (effect.age >= 0.38) {
        this._removeShotgunEffect(effect);
        this.shotgunEffects.splice(i, 1);
      } else {
        effect.tracers.visible = effect.age < 0.095;
        effect.tracers.material.opacity = Math.max(0, 0.8 * (1 - effect.age / 0.095));
        effect.smoke.material.opacity = 0.58 * (1 - effect.age / 0.38);
        effect.smoke.position.addScaledVector(effect.direction, 0.48 * dt);
        effect.smoke.position.y += 0.53 * dt;
        effect.smoke.scale.set(0.26 + effect.age * 1.6, 0.19 + effect.age * 1.3, 1);
      }
    }

    // 2. Active persistent bleeding wounds (pulsing arterial spurts + continuous drips!)
    const _wPos = new THREE.Vector3();
    const _wNorm = new THREE.Vector3();
    const _wQuat = new THREE.Quaternion();
    for (let i = this.activeWounds.length - 1; i >= 0; i--) {
      const w = this.activeWounds[i];
      w.remaining -= dt;
      if (w.remaining <= 0 || !w.anchorObj.parent) {
        this.activeWounds.splice(i, 1);
        continue;
      }

      w.pulsePhase += dt * 7.8; // ~1.25 Hz heartbeat arterial pulse
      w.dripCooldown -= dt;
      if (w.dripCooldown <= 0 && this.bloodParticles.length < MAX_BLOOD_PARTICLES) {
        const pulse = 0.5 + 0.5 * Math.sin(w.pulsePhase);
        const fade = Math.min(1, w.remaining / 3.0);
        w.dripCooldown = THREE.MathUtils.lerp(0.16, 0.045, pulse * Math.min(1, w.intensity * 0.6));

        _wPos.copy(w.localPos);
        w.anchorObj.localToWorld(_wPos);
        w.anchorObj.getWorldQuaternion(_wQuat);
        _wNorm.copy(w.localNormal).applyQuaternion(_wQuat).normalize();

        // Systolic arterial spurt vs steady downward ooze drip
        const isSpurt = pulse > 0.72 && Math.random() < 0.55 * fade;
        const mat = isSpurt ? this.bloodArterialMat : this.bloodDarkMat;
        const drop = new THREE.Mesh(this.bloodDropGeo, mat);
        drop.position.copy(_wPos);
        drop.scale.setScalar((isSpurt ? 0.55 : 0.72) * (0.7 + Math.random() * 0.5));

        const vel = isSpurt
          ? _wNorm.clone().multiplyScalar((0.9 + Math.random() * 1.4) * w.intensity).add(
              new THREE.Vector3((Math.random() - 0.5) * 0.6, 0.35 + Math.random() * 0.5, (Math.random() - 0.5) * 0.6)
            )
          : new THREE.Vector3((Math.random() - 0.5) * 0.25, -0.35 - Math.random() * 0.3, (Math.random() - 0.5) * 0.25);

        drop.lookAt(_wPos.clone().add(vel));
        this.scene.add(drop);
        this.bloodParticles.push({ mesh: drop, vel, life: 1.6 });
      }
    }

    // 3. Expanding wet blood pools
    for (const p of this.bloodPools) {
      if (p.currentR < p.targetR) {
        p.currentR = Math.min(p.targetR, p.currentR + dt * (p.targetR * 0.85));
        p.mesh.scale.setScalar(p.currentR);
      }
    }

    // 4. Physical falling dropped weapons (when arm is severed)
    for (const w of this.droppedWeapons) {
      if (w.settled) continue;
      const floorY = environment ? environment.getFloorHeightAt(w.mesh.position.x, w.mesh.position.z, w.mesh.position.y) : 0;
      w.vel.y -= 15.0 * dt;
      w.mesh.position.addScaledVector(w.vel, dt);
      w.mesh.rotation.x += w.angVel.x * dt;
      w.mesh.rotation.y += w.angVel.y * dt;
      w.mesh.rotation.z += w.angVel.z * dt;

      if (w.mesh.position.y <= floorY + 0.08) {
        w.mesh.position.y = floorY + 0.08;
        if (w.bounces < 1 && Math.abs(w.vel.y) > 1.8) {
          w.vel.y = -w.vel.y * 0.28;
          w.vel.x *= 0.45;
          w.vel.z *= 0.45;
          w.angVel.multiplyScalar(0.4);
          w.bounces++;
        } else {
          w.vel.set(0, 0, 0);
          w.angVel.set(0, 0, 0);
          w.mesh.rotation.x = 0;
          w.mesh.rotation.z = Math.PI / 2; // Lies flat on the ground
          w.settled = true;
        }
      }
    }

    // 5. Arrows collision & flight
    const hitboxesByTeam = { A: [], B: [] };
    const fighterById = new Map();
    for (const f of allFighters) {
      fighterById.set(f.id, f);
      if (f.hitboxes && f.hitboxes.length > 0) {
        hitboxesByTeam[f.team].push(...f.hitboxes);
      }
    }

    for (let i = this.activeArrows.length - 1; i >= 0; i--) {
      const a = this.activeArrows[i];
      a.life -= dt;
      if (a.life <= 0) {
        if (a.mesh.parent) a.mesh.parent.remove(a.mesh);
        this.activeArrows.splice(i, 1);
        continue;
      }
      if (a.stuck) continue;

      const prevPos = a.mesh.position.clone();
      a.vel.y -= 9.8 * dt;
      const nextPos = prevPos.clone().addScaledVector(a.vel, dt);

      const stepVec = nextPos.clone().sub(prevPos);
      const stepLen = stepVec.length();

      if (stepLen > 0.001) {
        const dirNorm = stepVec.clone().normalize();
        raycaster.set(prevPos, dirNorm);
        raycaster.far = stepLen + 0.16;

        const envHits = envMeshes.length > 0 ? raycaster.intersectObjects(envMeshes, false) : [];
        const envHit = envHits.length > 0 ? envHits[0] : null;

        const opposingTeam = a.ownerTeam === 'A' ? 'B' : 'A';
        const opposingBoxes = hitboxesByTeam[opposingTeam];
        let charHit = null;
        let hitVictim = null;

        if (opposingBoxes.length > 0) {
          const hits = raycaster.intersectObjects(opposingBoxes, false);
          for (const h of hits) {
            const lid = h.object.userData.limbId;
            const vic = fighterById.get(h.object.userData.fighterId);
            if (vic && lid && !vic.combatState.limbs[lid]?.severed) {
              charHit = h;
              hitVictim = vic;
              break;
            }
          }
        }

        if (envHit && (!charHit || envHit.distance <= charHit.distance)) {
          a.stuck = true;
          a.mesh.position.copy(envHit.point);
          a.mesh.lookAt(envHit.point.clone().add(dirNorm));
          continue;
        }

        if (charHit && hitVictim) {
          const limbId = charHit.object.userData.limbId;
          a.stuck = true;
          a.mesh.position.copy(charHit.point);
          charHit.object.attach(a.mesh);
          this.registerHit({
            attackerIsPlayer: a.isPlayer,
            victim: hitVictim,
            limbId,
            hitPoint: charHit.point,
            arrowDir: dirNorm,
            hitWeapon: 'arrow'
          });
          continue;
        }
      }

      if (nextPos.y <= 0.03) {
        a.mesh.position.set(nextPos.x, 0.03, nextPos.z);
        a.stuck = true;
        continue;
      }

      a.mesh.position.copy(nextPos);
      a.mesh.lookAt(nextPos.clone().add(a.vel));
    }

    // 6. Blood droplet physics & realistic streaking along velocity
    for (let i = this.bloodParticles.length - 1; i >= 0; i--) {
      const b = this.bloodParticles[i];
      b.life -= dt;
      b.vel.y -= 13.5 * dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      if (b.vel.lengthSq() > 0.04) {
        b.mesh.lookAt(b.mesh.position.clone().add(b.vel));
      }

      const floorY = environment ? environment.getFloorHeightAt(b.mesh.position.x, b.mesh.position.z, b.mesh.position.y) : 0;
      if (b.mesh.position.y <= floorY + 0.008) {
        this.spawnBloodPool(b.mesh.position.x, b.mesh.position.z, 0.08 + Math.random() * 0.16, floorY + 0.006);
        this.scene.remove(b.mesh);
        this.bloodParticles.splice(i, 1);
      } else if (b.life <= 0) {
        this.scene.remove(b.mesh);
        this.bloodParticles.splice(i, 1);
      }
    }

    // 7. Severed limb physics
    for (let i = this.severedLimbs.length - 1; i >= 0; i--) {
      const s = this.severedLimbs[i];
      if (s.bleedTimer > 0) {
        s.bleedTimer -= dt;
        if (Math.random() < 0.45) {
          this.spawnBloodBurst(s.mesh.position, new THREE.Vector3(0, 1, 0), 3, 0.35);
        }
      }
      const floorY = environment ? environment.getFloorHeightAt(s.mesh.position.x, s.mesh.position.z, s.mesh.position.y) : 0;
      if (s.mesh.position.y > floorY + 0.11) {
        s.vel.y -= 15.0 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += s.angVel.x * dt;
        s.mesh.rotation.y += s.angVel.y * dt;
        s.mesh.rotation.z += s.angVel.z * dt;
      } else {
        s.mesh.position.y = floorY + 0.11;
        s.vel.set(0, 0, 0);
      }
    }
  }
}
