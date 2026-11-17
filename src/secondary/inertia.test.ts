import { describe, expect, it } from 'vitest';
import { computeScarfInertia } from './inertia';
import type { Vec3Like } from './LegTargets';

const ZERO: Vec3Like = { x: 0, y: 0, z: 0 };
const GAINS = { inertiaV: 0.065, inertiaA: 0.012 };

function v(x: number, y = 0, z = 0): Vec3Like {
  return { x, y, z };
}

describe('computeScarfInertia', () => {
  it('opposes velocity', () => {
    const inertia = computeScarfInertia(v(1.2), ZERO, GAINS);
    expect(inertia.x).toBeCloseTo(-0.065 * 1.2, 12);
    expect(inertia.x * 1.2).toBeLessThan(0);
  });

  it('opposes acceleration', () => {
    const inertia = computeScarfInertia(ZERO, v(4), GAINS);
    expect(inertia.x).toBeCloseTo(-0.012 * 4, 12);
    expect(inertia.x * 4).toBeLessThan(0);
  });

  it('clamps the inertia vector length', () => {
    const inertia = computeScarfInertia(v(100), ZERO, GAINS);
    expect(Math.hypot(inertia.x, inertia.y, inertia.z)).toBeCloseTo(0.18, 12);
  });

  it('returns zero for zero motion', () => {
    const inertia = computeScarfInertia(ZERO, ZERO, GAINS);
    expect(inertia).toEqual(ZERO);
  });
});
