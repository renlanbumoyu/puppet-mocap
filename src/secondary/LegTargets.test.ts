import { describe, expect, it } from 'vitest';
import {
  computeLegTargets,
  LEG_LIMITS,
  SUSPENDED_HANG,
  type Vec3Like,
} from './LegTargets';

const DEG = Math.PI / 180;
const ZERO: Vec3Like = { x: 0, y: 0, z: 0 };
const NO_PHASE = { phaseEnabled: false } as const;

function v(x: number, y = 0, z = 0): Vec3Like {
  return { x, y, z };
}

describe('computeLegTargets', () => {
  it('keeps the suspended rest bend', () => {
    const targets = computeLegTargets(ZERO, ZERO, 0, NO_PHASE);
    expect(targets.pitch).toBeCloseTo(0, 12);
    expect(targets.roll).toBeCloseTo(0, 12);
    expect(targets.knee).toBeCloseTo(3 * DEG, 12);
    expect(targets.foot).toBeCloseTo(-0.85 * 3 * DEG, 12);
  });

  it('lags backward when moving forward', () => {
    const targets = computeLegTargets(v(0, 0, 1.2), ZERO, 0, NO_PHASE);
    expect(targets.pitch).toBeCloseTo(0.16 * 1.2, 12);
    expect(targets.roll).toBeCloseTo(0, 12);
    expect(targets.knee).toBeCloseTo(3 * DEG + 0.1 * 1.2, 12);
  });

  it('lags left when moving right', () => {
    const targets = computeLegTargets(v(1.2), ZERO, 0, NO_PHASE);
    expect(targets.roll).toBeCloseTo(-0.1 * 1.2, 12);
    expect(targets.pitch).toBeCloseTo(0, 12);
  });

  it('bends the knee more while descending', () => {
    const targets = computeLegTargets(v(0, -0.7), ZERO, 0, NO_PHASE);
    expect(targets.knee).toBeCloseTo(3 * DEG + 0.15 * 0.7, 12);
    expect(targets.pitch).toBeCloseTo(0, 12);
  });

  it('adds acceleration in the same lag direction', () => {
    const pitch = computeLegTargets(ZERO, v(0, 0, 4), 0, NO_PHASE).pitch;
    const roll = computeLegTargets(ZERO, v(4), 0, NO_PHASE).roll;
    expect(pitch).toBeCloseTo(0.015 * 4, 12);
    expect(roll).toBeCloseTo(-0.012 * 4, 12);
  });

  it('clamps extreme inputs', () => {
    const targets = computeLegTargets(v(100, -100, 100), v(100, -100, 100), 0, NO_PHASE);
    expect(targets.pitch).toBeCloseTo(LEG_LIMITS.maxPitch, 12);
    expect(targets.roll).toBeCloseTo(-LEG_LIMITS.maxRoll, 12);
    expect(targets.knee).toBeCloseTo(LEG_LIMITS.maxKnee, 12);
    expect(targets.foot).toBeCloseTo(-LEG_LIMITS.maxFoot, 12);
  });

  it('is linear while unclamped', () => {
    const v1 = v(0.2, -0.1, 0.3);
    const v2 = v(0.1, -0.2, 0.2);
    const sum = v(v1.x + v2.x, v1.y + v2.y, v1.z + v2.z);
    const a = computeLegTargets(v1, ZERO, 0, NO_PHASE);
    const b = computeLegTargets(v2, ZERO, 0, NO_PHASE);
    const total = computeLegTargets(sum, ZERO, 0, NO_PHASE);
    expect(total.pitch).toBeCloseTo(a.pitch + b.pitch, 9);
    expect(total.roll).toBeCloseTo(a.roll + b.roll, 9);
    // knee uses hypot(vx, vz), so it is not linear in the velocity vector.
    expect(total.knee).toBeLessThanOrEqual(LEG_LIMITS.maxKnee);
  });

  it('desynchronizes left and right legs', () => {
    const left = computeLegTargets(v(0, 0, 1.2), ZERO, 0, { side: 'L' });
    const right = computeLegTargets(v(0, 0, 1.2), ZERO, 0, { side: 'R' });
    expect(right.pitch).not.toBe(left.pitch);
    expect(right.knee).not.toBe(left.knee);
    expect(right.pitch).toBeGreaterThan(left.pitch);
  });

  it('ignores non-finite inputs', () => {
    const targets = computeLegTargets(
      { x: Number.NaN, y: 0, z: 1.2 },
      { x: 0, y: Number.POSITIVE_INFINITY, z: 0 },
      Number.NaN,
      NO_PHASE,
    );
    expect(Number.isFinite(targets.pitch)).toBe(true);
    expect(Number.isFinite(targets.roll)).toBe(true);
    expect(Number.isFinite(targets.knee)).toBe(true);
    expect(Number.isFinite(targets.foot)).toBe(true);
    expect(targets.pitch).toBeCloseTo(0.16 * 1.2, 12);
  });
});

describe('computeLegTargets suspended hang', () => {
  const HANG = { hangPose: SUSPENDED_HANG, phaseEnabled: false } as const;

  it('rests at the documented hang pose', () => {
    const targets = computeLegTargets(ZERO, ZERO, 0, HANG);
    expect(targets.pitch).toBeCloseTo(6 * DEG, 12);
    expect(targets.knee).toBeCloseTo(15 * DEG, 12);
    expect(targets.foot).toBeCloseTo(-8 * DEG, 12);
  });

  it('adds motion on top of the hang pose', () => {
    const targets = computeLegTargets(v(0, 0, 1.2), ZERO, 0, HANG);
    expect(targets.pitch).toBeCloseTo(6 * DEG + 0.16 * 1.2, 12);
    expect(targets.knee).toBeCloseTo(15 * DEG + 0.1 * 1.2, 12);
  });

  it('clamps knee and foot at the limits', () => {
    const targets = computeLegTargets(v(100, -100, 100), ZERO, 0, HANG);
    expect(targets.knee).toBeCloseTo(LEG_LIMITS.maxKnee, 12);
    expect(targets.foot).toBeCloseTo(-LEG_LIMITS.maxFoot, 12);
    expect(targets.pitch).toBeLessThanOrEqual(LEG_LIMITS.maxPitch);
  });
});
