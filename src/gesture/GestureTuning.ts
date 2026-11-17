import * as THREE from 'three';

const DEG = Math.PI / 180;

export interface GestureTuning {
  targetAnglesDeg: {
    pointForward: number;
    supportUpperForward: number;
    supportForeUp: number;
    upForward: number;
    downForward: number;
  };
  enterAngleDeg: number;
  exitAngleDeg: number;
  margin: number;
  timingsSec: {
    holdEnter: number;
    holdExit: number;
    lost: number;
    cooldown: number;
  };
  smoothing: {
    alpha60: number;
    visibilityMin: number;
    projectionMin: number;
  };
  weights: {
    left: { point: number; support: number; straight: number };
    right: { point: number; support: number; straight: number };
    up: { upper: number; fore: number; straight: number };
    down: { fore: number; bend: number };
  };
  gates: {
    pointForwardAbsMin: number;
    pointAbsYMax: number;
    pointStraightMin: number;
    supportUpperYMax: number;
    supportElbowDotMax: number;
    supportForeZMin: number;
    upUpperYMin: number;
    upForeYMin: number;
    upArmAbsXMax: number;
    upStraightMin: number;
    downForeYMax: number;
    downForeZMin: number;
    downUpperYMax: number;
    downUpperZMin: number;
    downElbowDotMax: number;
  };
  enablePositionGate: boolean;
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export const DEFAULT_GESTURE_TUNING: GestureTuning = {
  targetAnglesDeg: {
    pointForward: 19.9,
    supportUpperForward: 19.9,
    supportForeUp: 11.5,
    upForward: 21.6,
    downForward: 30.0,
  },
  enterAngleDeg: 36.9,
  exitAngleDeg: 43.95,
  margin: 0.06,
  timingsSec: {
    holdEnter: 0.12,
    holdExit: 0.2,
    lost: 0.25,
    cooldown: 0.15,
  },
  smoothing: {
    alpha60: 0.35,
    visibilityMin: 0.5,
    projectionMin: 0.25,
  },
  weights: {
    left: { point: 0.55, support: 0.25, straight: 0.2 },
    right: { point: 0.55, support: 0.25, straight: 0.2 },
    up: { upper: 0.45, fore: 0.25, straight: 0.3 },
    down: { fore: 0.75, bend: 0.25 },
  },
  gates: {
    pointForwardAbsMin: 0.45,
    pointAbsYMax: 0.45,
    pointStraightMin: 0.8,
    supportUpperYMax: 0.35,
    supportElbowDotMax: 0.65,
    supportForeZMin: 0.35,
    upUpperYMin: 0.45,
    upForeYMin: 0.35,
    upArmAbsXMax: 0.75,
    upStraightMin: 0.75,
    downForeYMax: -0.4,
    downForeZMin: 0.0,
    downUpperYMax: 0.25,
    downUpperZMin: -0.2,
    downElbowDotMax: 0.65,
  },
  enablePositionGate: false,
};

export interface GestureTargets {
  pointL: THREE.Vector3;
  pointR: THREE.Vector3;
  supportUpper: THREE.Vector3;
  supportFore: THREE.Vector3;
  upYZ: THREE.Vector2;
  downYZ: THREE.Vector2;
}

export function mergeGestureTuning(
  base: GestureTuning,
  patch: DeepPartial<GestureTuning>,
): GestureTuning {
  return {
    ...base,
    ...patch,
    targetAnglesDeg: { ...base.targetAnglesDeg, ...patch.targetAnglesDeg },
    timingsSec: { ...base.timingsSec, ...patch.timingsSec },
    smoothing: { ...base.smoothing, ...patch.smoothing },
    weights: {
      left: { ...base.weights.left, ...patch.weights?.left },
      right: { ...base.weights.right, ...patch.weights?.right },
      up: { ...base.weights.up, ...patch.weights?.up },
      down: { ...base.weights.down, ...patch.weights?.down },
    },
    gates: { ...base.gates, ...patch.gates },
  };
}

export function createGestureTuning(
  patch: DeepPartial<GestureTuning> = {},
): GestureTuning {
  return mergeGestureTuning(DEFAULT_GESTURE_TUNING, patch);
}

export function buildGestureTargets(tuning: GestureTuning): GestureTargets {
  const { targetAnglesDeg } = tuning;
  const point = targetAnglesDeg.pointForward * DEG;
  const supportUpper = targetAnglesDeg.supportUpperForward * DEG;
  const supportFore = targetAnglesDeg.supportForeUp * DEG;
  const up = targetAnglesDeg.upForward * DEG;
  const down = targetAnglesDeg.downForward * DEG;

  return {
    pointL: new THREE.Vector3(-Math.cos(point), 0, Math.sin(point)).normalize(),
    pointR: new THREE.Vector3(Math.cos(point), 0, Math.sin(point)).normalize(),
    supportUpper: new THREE.Vector3(
      0,
      -Math.cos(supportUpper),
      Math.sin(supportUpper),
    ).normalize(),
    supportFore: new THREE.Vector3(
      0,
      Math.sin(supportFore),
      Math.cos(supportFore),
    ).normalize(),
    upYZ: new THREE.Vector2(Math.cos(up), Math.sin(up)).normalize(),
    downYZ: new THREE.Vector2(-Math.cos(down), Math.sin(down)).normalize(),
  };
}
