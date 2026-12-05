import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MAX_HP, COMMANDER_MAX_HP, TEAM_COLORS, TEAM_SPAWNS } from './config.js?v=12';
import { createSceneContext } from './scene.js?v=13';
import { createArenaEnvironment } from './environment.js?v=12';
import { createFallbackBaseScene } from './rig.js?v=12';
import { VictimAudioSystem } from './audio.js?v=13';
import { CombatSystem } from './combat.js?v=12';
import { PlayerController } from './player.js?v=16';
import { AIFighterController, getSquadSpawn } from './fighterAI.js?v=12';
import { TeamSetupUI } from './teamSetup.js?v=13';
import { TouchControls } from './touchControls.js?v=15';
import { RigDebugOverlay } from './debugOverlay.js';
import {
  updatePlayerHUD,
  updateTeamRosterHUD,
  updateControlsHelp,
  showStartMenu,
  hideStartMenu,
  showEventBanner,
  setStatusText,
  setAssetFileStatus
} from './hud.js?v=12';

const ASSET_URLS = {
  commander: './assets/commander/commander_weapon_ready.glb',
  soldier:   './assets/soldier/soldier_weapon_ready.glb'
};

const { scene, camera, renderer, resizeViewport } = createSceneContext();
const environment = createArenaEnvironment(scene);
const audio = new VictimAudioSystem();
const teamSetup = new TeamSetupUI();
const debugOverlay = new RigDebugOverlay(scene);

const loader = new GLTFLoader();

// Role-specific loaded GLB assets:
// - Both Commanders (You + Enemy Commander) use commander_weapon_ready.glb
// - All Soldiers (Team A Allies + Team B Enemy Scouts) use soldier_weapon_ready.glb
const roleAssets = {
  playerOverride: { scene: null, animations: [], loaded: false, label: null },
  commander:      { scene: null, animations: [], loaded: false, label: 'fallback' },
  soldier:        { scene: null, animations: [], loaded: false, label: 'fallback' }
};

let matchActive = false;
let victoryAnnounced = false;
let aiFighters = [];

const fallbackTeamABase = createFallbackBaseScene(TEAM_COLORS.A.body, TEAM_COLORS.A.accent);
const fallbackTeamBBase = createFallbackBaseScene(TEAM_COLORS.B.body, TEAM_COLORS.B.accent);

function getAllFighterDescriptors() {
  const list = [player.getTargetDescriptor()];
  for (const ai of aiFighters) {
    list.push(ai.getTargetDescriptor());
  }
  return list;
}

function syncHUDAndCheckBanner() {
  const all = getAllFighterDescriptors();
  updatePlayerHUD(player.combatState, player.weaponType);
  updateTeamRosterHUD(all);
  touchControls.refresh();

  if (!matchActive || victoryAnnounced) return;

  const aliveA = all.filter(f => f.team === 'A' && f.combatState.alive).length;
  const aliveB = all.filter(f => f.team === 'B' && f.combatState.alive).length;

  if (aliveB === 0 && aliveA > 0) {
    victoryAnnounced = true;
    showEventBanner('TEAM A VICTORY! — GAMEPLAY STAYS LIVE (PRESS [R] TO RESTART)');
    setStatusText('Team A Victory! Keep roaming or click RESTART [R] anytime.');
  } else if (aliveA === 0 && aliveB > 0) {
    victoryAnnounced = true;
    showEventBanner('TEAM B VICTORY! — PRESS [R] OR CLICK RESTART');
    setStatusText('Team B Victory! Click RESTART [R] or TEAM SETUP to play again.');
  }
}

function getEnemyCommander() {
  return aiFighters.find(ai => ai.team === 'B' && ai.isCommander) || null;
}

function areAllEnemyScoutsDead() {
  return aiFighters.filter(ai => ai.team === 'B' && !ai.isCommander && ai.combatState.alive).length === 0;
}

function handleFighterDecapitated(victim) {
  if (!matchActive) return;
  const commander = getEnemyCommander();
  if (!commander || !commander.combatState.alive) return;

  if (victim.team === 'A') {
    audio.speakCommanderLine('losers, go back, you cant defeat us');
  } else if (victim.team === 'B' && !victim.isCommander) {
    const aliveTeamB = aiFighters.filter(ai => ai.team === 'B' && ai.combatState.alive);
    if (aliveTeamB.length === 1 && aliveTeamB[0].isCommander) {
      audio.speakCommanderLine('i am the last but you cant take me down easily');
      const mode = Math.random() < 0.5 ? 'hide_in_house' : 'snipe_rooftop';
      commander.activateLastStand(mode);

      if (mode === 'hide_in_house') {
        showEventBanner('ALL SCOUTS DEAD! COMMANDER SPRINTING INTO THE HOUSE!');
        setStatusText('Commander sped up & retreated into the Safe House (open doorway on left)!');
      } else {
        showEventBanner('ALL SCOUTS DEAD! COMMANDER CLIMBING THE TALL BUILDING TO SNIPE!');
        setStatusText('Commander sped up & is climbing the tall Sniper Tower on the right to snipe!');
      }
    } else {
      audio.speakCommanderLine('one down, but we all still will kick your ass');
    }
  }
}

const combat = new CombatSystem(
  scene,
  audio,
  syncHUDAndCheckBanner,
  handleFighterDecapitated,
  areAllEnemyScoutsDead
);

function toggleDebugOverlay() {
  const on = debugOverlay.toggle(player.rig);
  const btn = document.getElementById('toggle-debug-btn');
  if (btn) btn.classList.toggle('active-debug', on);
}

const player = new PlayerController({
  scene,
  camera,
  combat,
  audio,
  environment,
  getOpponents: () => aiFighters
    .filter(ai => ai.team === 'B')
    .map(ai => ai.getTargetDescriptor()),
  isMatchActive: () => matchActive,
  onRestartRequested: () => {
    if (matchActive && !touchControls.requiresLandscape) spawnTeamsAndStart(true);
  },
  onToggleDebug: toggleDebugOverlay,
  onWeaponChanged: () => {
    updateControlsHelp(player.weaponType);
    syncHUDAndCheckBanner();
  }
});

function resizeGame(touchMode = player.usesTouchInput) {
  const { width, height } = resizeViewport(touchMode);
  player.handleResize(width, height);
}

const touchControls = new TouchControls(player, renderer.domElement, resizeGame);

function clearAIFighters() {
  for (const ai of aiFighters) {
    ai.dispose();
  }
  aiFighters = [];
}

function getModelForRole(role, team) {
  if (role === 'player' && roleAssets.playerOverride.loaded && roleAssets.playerOverride.scene) {
    return {
      scene: roleAssets.playerOverride.scene,
      animations: roleAssets.playerOverride.animations,
      isFallback: false
    };
  }
  const effectiveRole = role === 'player' ? 'commander' : role;
  const entry = roleAssets[effectiveRole];
  if (entry && entry.loaded && entry.scene) {
    return { scene: entry.scene, animations: entry.animations, isFallback: false };
  }
  if (roleAssets.commander.loaded && roleAssets.commander.scene) {
    return { scene: roleAssets.commander.scene, animations: roleAssets.commander.animations, isFallback: false };
  }
  return {
    scene: team === 'A' ? fallbackTeamABase : fallbackTeamBBase,
    animations: [],
    isFallback: true
  };
}

function refreshAssetStatusLabel() {
  const youLabel = roleAssets.playerOverride.loaded
    ? roleAssets.playerOverride.label
    : roleAssets.commander.label;
  setAssetFileStatus(
    `Commanders (You & Enemy): ${youLabel} | All Soldiers (Allies & Enemies): ${roleAssets.soldier.label}`
  );
}

function spawnTeamsAndStart(activateBattle = true) {
  combat.clearAll();
  clearAIFighters();
  victoryAnnounced = false;

  const loadouts = teamSetup.resolveBattleLoadouts();

  // 1. Spawn Player (Team A, slot 0)
  const playerSlot = loadouts.teamA[0];
  const playerModel = getModelForRole('player', 'A');
  player.spawn(
    playerModel.scene,
    playerModel.isFallback,
    playerSlot.weapon,
    TEAM_SPAWNS.A,
    playerModel.animations
  );

  // 2. Spawn 4 Team A Subordinates (Soldier GLB!)
  const soldierModelA = getModelForRole('soldier', 'A');
  for (let i = 1; i < loadouts.teamA.length; i++) {
    const slot = loadouts.teamA[i];
    const ally = new AIFighterController({
      id: slot.id,
      name: slot.name,
      team: 'A',
      slotIndex: i,
      isCommander: false,
      maxHp: MAX_HP,
      scene,
      combat,
      audio,
      environment,
      getAllFighters: getAllFighterDescriptors,
      getPlayerPos: () => player.pos,
      isMatchActive: () => matchActive
    });
    ally.spawn(
      soldierModelA.scene,
      soldierModelA.isFallback,
      slot.weapon,
      getSquadSpawn(player.pos, i),
      soldierModelA.animations
    );
    aiFighters.push(ally);
  }

  // 3. Spawn Team B: slot 0 = Enemy Commander (Commander GLB!), slots 1..4 = Scouts (Soldier GLB!)
  const commanderModel = getModelForRole('commander', 'B');
  const soldierModelB = getModelForRole('soldier', 'B');
  const rangedScouts = loadouts.teamB.filter(slot => !slot.isCommander && slot.weapon !== 'sword');
  const towerScoutId = rangedScouts[Math.floor(Math.random() * rangedScouts.length)]?.id;

  for (let i = 0; i < loadouts.teamB.length; i++) {
    const slot = loadouts.teamB[i];
    const isCommander = Boolean(slot.isCommander);
    const chosenModel = isCommander ? commanderModel : soldierModelB;

    const enemy = new AIFighterController({
      id: slot.id,
      name: slot.name,
      team: 'B',
      slotIndex: i,
      isCommander,
      maxHp: isCommander ? COMMANDER_MAX_HP : MAX_HP,
      scene,
      combat,
      audio,
      environment,
      getAllFighters: getAllFighterDescriptors,
      getPlayerPos: () => player.pos,
      isMatchActive: () => matchActive
    });
    enemy.spawn(
      chosenModel.scene,
      chosenModel.isFallback,
      slot.weapon,
      getSquadSpawn(TEAM_SPAWNS.B, i),
      chosenModel.animations
    );
    enemy.towerScout = slot.id === towerScoutId;
    aiFighters.push(enemy);
  }

  debugOverlay.setEnabled(debugOverlay.enabled, player.rig);

  matchActive = activateBattle;
  touchControls.setPlaying(activateBattle);
  updateControlsHelp(player.weaponType);
  syncHUDAndCheckBanner();

  if (activateBattle) {
    hideStartMenu();
    audio.ensureContext();
    if (player.weaponType === 'shotgun') {
      const openingRig = player.rig;
      setTimeout(() => {
        if (player.rig === openingRig && player.weaponType === 'shotgun' && player.hasWeapon()) {
          audio.playShotgunReload(false, 0);
        }
      }, 120);
    }
    setStatusText('5v5 live battle! Hold Shift to run, [V] for 55-bone IK debug overlay, [R] to restart.');
    audio.speakCommanderLine('We are ready to finish you off');
  }
}

function loadRoleGLB(role, url, shortLabel) {
  return new Promise((resolve) => {
    loader.load(
      url,
      (gltf) => {
        roleAssets[role] = {
          scene: gltf.scene,
          animations: gltf.animations || [],
          loaded: true,
          label: shortLabel
        };
        resolve(true);
      },
      undefined,
      (err) => {
        console.warn(`Could not load ${role} GLB (${url}):`, err);
        resolve(false);
      }
    );
  });
}

// Auto-load Commander & Soldier 55-bone weapon-ready GLBs:
// You + Enemy Commander -> commander_weapon_ready.glb
// All Team A & Team B Soldiers -> soldier_weapon_ready.glb
setAssetFileStatus('Loading Commander & Soldier 55-bone GLB assets...');
Promise.all([
  loadRoleGLB('commander', ASSET_URLS.commander, 'commander_weapon_ready.glb'),
  loadRoleGLB('soldier',   ASSET_URLS.soldier,   'soldier_weapon_ready.glb')
]).then(() => {
  refreshAssetStatusLabel();
  spawnTeamsAndStart(matchActive);
});

showStartMenu();

// Start Menu & HUD Buttons
document.getElementById('start-battle-btn')?.addEventListener('click', () => {
  if (touchControls.requiresLandscape) return;
  spawnTeamsAndStart(true);
  touchControls.requestLandscape();
});

document.getElementById('respawn-btn')?.addEventListener('click', () => {
  spawnTeamsAndStart(true);
});

document.getElementById('open-setup-btn')?.addEventListener('click', () => {
  player.stopAiming();
  touchControls.setPlaying(false);
  showStartMenu();
});

document.getElementById('toggle-debug-btn')?.addEventListener('click', toggleDebugOverlay);

// Optional custom .GLB upload in Start Menu overrides Player character asset
document.getElementById('glb-input')?.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  setAssetFileStatus(`Loading custom player asset ${file.name}...`);
  const url = URL.createObjectURL(file);

  loader.load(
    url,
    (gltf) => {
      roleAssets.playerOverride = {
        scene: gltf.scene,
        animations: gltf.animations || [],
        loaded: true,
        label: file.name
      };
      refreshAssetStatusLabel();
      spawnTeamsAndStart(matchActive);
      URL.revokeObjectURL(url);
    },
    undefined,
    (err) => {
      console.error('Failed to load GLB:', err);
      setAssetFileStatus('Failed to load custom .glb file.');
      URL.revokeObjectURL(url);
    }
  );
});

const viewportObserver = new ResizeObserver(() => resizeGame());
viewportObserver.observe(renderer.domElement);
window.addEventListener('resize', () => resizeGame());

const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (touchControls.requiresLandscape) return;

  player.update(dt);
  for (const ai of aiFighters) {
    ai.update(dt);
  }
  combat.update(dt, getAllFighterDescriptors(), environment);
  debugOverlay.update(player.rig, player.weaponController);

  renderer.render(scene, camera);
}

animate();
