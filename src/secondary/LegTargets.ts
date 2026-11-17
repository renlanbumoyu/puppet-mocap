export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface LegTargets {
  pitch: number;
  roll: number;
  knee: number;
  foot: number;
}

export interface LegTargetOptions {
  side?: 'L' | 'R';
  phaseEnabled?: boolean;
  gainScale?: number;
}

const DEG = Math.PI / 180;

export const LEG_LIMITS = {
  maxPitch: 18 * DEG,
  maxRoll: 10 * DEG,
  maxKnee: 25 * DEG,
  maxFoot: 8 * DEG,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function computeLegTargets(
  velocity: Vec3Like,
  acceleration: Vec3Like,
  time: number,
  options: LegTargetOptions = {},
): LegTargets {
  const side = options.side ?? 'L';
  const phaseEnabled = options.phaseEnabled ?? true;
  const gainScale = options.gainScale ?? (side === 'R' ? 1.1 : 1);
  const phase = side === 'R' ? 0.35 : 0;
  const t = finite(time);

  const vx = finite(velocity.x);
  const vy = finite(velocity.y);
  const vz = finite(velocity.z);
  const ax = finite(acceleration.x);
  const ay = finite(acceleration.y);
  const az = finite(acceleration.z);
  const speedXZ = Math.hypot(vx, vz);

  const pitch = clamp(
    gainScale * (0.16 * vz + 0.015 * az) +
      (phaseEnabled ? 0.02 * Math.sin(t * 1.7 + phase) : 0),
    -LEG_LIMITS.maxPitch,
    LEG_LIMITS.maxPitch,
  );
  const roll = clamp(
    gainScale * (-0.1 * vx - 0.012 * ax),
    -LEG_LIMITS.maxRoll,
    LEG_LIMITS.maxRoll,
  );
  const knee = clamp(
    3 * DEG +
      gainScale *
        (0.1 * speedXZ +
          0.15 * Math.max(0, -vy) +
          0.04 * Math.max(0, -ay)),
    0,
    LEG_LIMITS.maxKnee,
  );
  const foot = clamp(
    -0.85 * (pitch + knee),
    -LEG_LIMITS.maxFoot,
    LEG_LIMITS.maxFoot,
  );

  return { pitch, roll, knee, foot };
}
