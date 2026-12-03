export const MAX_HP = 100;
export const COMMANDER_MAX_HP = 220;
export const TEAM_SIZE = 5;
export const WEAPON_CYCLE = ['bow', 'sword', 'shotgun'];
export const CROUCH_DROP = 0.35;
export const CROUCH_SPEED_MULTIPLIER = 0.56;

export const DAMAGE = {
  TORSO: 18,
  LIMB_HIT: 12,
  LIMB_SEVER: 24,
  SWORD_TORSO: 20,
  SWORD_LIMB_HIT: 14,
  SHOTGUN_TORSO: 44,
  SHOTGUN_LIMB_HIT: 32,
  DEFAULT_HITS_TO_SEVER: 3,
  HEAD_HITS_TO_SEVER: 4
};

export const LIMB_CONFIG = [
  { id: 'head', label: 'Head',      boneKey: 'head',      hitsToSever: 4, size: [0.24, 0.28, 0.24], offset: [0, 0.12, 0] },
  { id: 'armL', label: 'Left Arm',  boneKey: 'upperArmL', hitsToSever: 3, size: [0.16, 0.55, 0.16], offset: [0, 0.24, 0] },
  { id: 'armR', label: 'Right Arm', boneKey: 'upperArmR', hitsToSever: 3, size: [0.16, 0.55, 0.16], offset: [0, 0.24, 0] },
  { id: 'legL', label: 'Left Leg',  boneKey: 'thighL',    hitsToSever: 3, size: [0.18, 0.78, 0.18], offset: [0, 0.36, 0] },
  { id: 'legR', label: 'Right Leg', boneKey: 'thighR',    hitsToSever: 3, size: [0.18, 0.78, 0.18], offset: [0, 0.36, 0] }
];

export const SWORD_CONFIG = {
  REACH: 2.35,
  SWING_DURATION: 0.36,
  SWING_COOLDOWN: 0.48,
  HIT_WINDOW_START: 0.32,
  HIT_WINDOW_END: 0.72
};

export const SHOTGUN_CONFIG = {
  COOLDOWN: 0.78,
  PUMP_DURATION: 0.62,
  FLASH_DURATION: 0.085,
  MAX_RANGE: 45,
  PELLETS_VISUAL: 7,
  BLOOD_COUNT: 115,
  EXTRA_BLOOD_POOLS: 3
};

export const AI_CONFIG = {
  PREFERRED_MIN_DIST: 6.5,
  PREFERRED_MAX_DIST: 13.5,
  STRAFE_SPEED: 2.4,
  AIM_STRAFE_SPEED: 0.95,
  FIRE_COOLDOWN_MIN: 1.5,
  FIRE_COOLDOWN_MAX: 2.7,
  DRAW_DURATION: 1.1,
  ARROW_SPEED: 34,
  BASE_SPREAD: 0.05,
  ARM_SEVER_SPREAD: 0.11,

  MELEE_ENGAGE_DIST: 2.05,
  MELEE_CHASE_SPEED: 3.05,
  MELEE_WINDUP_DURATION: 0.42,
  MELEE_COOLDOWN_MIN: 0.85,
  MELEE_COOLDOWN_MAX: 1.45
};

export const TEAM_COLORS = {
  A: {
    body: 0x2e4a62,
    accent: 0x4fc3f7,
    ring: 0x29b6f6,
    playerRing: 0x00e5ff,
    fletch: 0x29b6f6,
    bowStave: 0x5d4037,
    bladeTint: 0xe3f2fd,
    guardColor: 0x4fc3f7
  },
  B: {
    body: 0x5c2b2b,
    accent: 0xff8a80,
    ring: 0xff5252,
    commanderRing: 0xffd54f,
    fletch: 0xffab00,
    bowStave: 0x3e2723,
    bladeTint: 0xffcdd2,
    guardColor: 0xff5252
  }
};

export const TEAM_SPAWNS = {
  A: { x: 0, z: 6.4 },
  B: { x: 0, z: -9.8 }
};
