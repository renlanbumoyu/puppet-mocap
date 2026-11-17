import type { Vec3Like } from './LegTargets';

export interface InertiaGains {
  inertiaV: number;
  inertiaA: number;
  maxInertia?: number;
}

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function computeScarfInertia(
  velocity: Vec3Like,
  acceleration: Vec3Like,
  gains: InertiaGains,
): Vec3Like {
  const maxInertia = gains.maxInertia ?? 0.18;
  let x = -finite(velocity.x) * gains.inertiaV - finite(acceleration.x) * gains.inertiaA;
  let y = -finite(velocity.y) * gains.inertiaV - finite(acceleration.y) * gains.inertiaA;
  let z = -finite(velocity.z) * gains.inertiaV - finite(acceleration.z) * gains.inertiaA;

  const length = Math.hypot(x, y, z);
  if (length > maxInertia && length > 0) {
    const scale = maxInertia / length;
    x *= scale;
    y *= scale;
    z *= scale;
  }
  return { x: x || 0, y: y || 0, z: z || 0 };
}
