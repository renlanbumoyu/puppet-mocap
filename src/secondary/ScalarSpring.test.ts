import { describe, expect, it } from 'vitest';
import { ScalarSpring } from './ScalarSpring';

const DEG = Math.PI / 180;
const STEP = 1 / 60;

function makeSpring(
  stiffness = 70,
  damping = 9,
  maxOmega = 12,
  min = -1,
  max = 1,
  initial = 0,
): ScalarSpring {
  return new ScalarSpring(
    { stiffness, damping, maxOmega, min, max },
    initial,
  );
}

describe('ScalarSpring', () => {
  it('stays at equilibrium', () => {
    const spring = makeSpring();
    spring.value = 0.25;
    const before = spring.value;
    for (let i = 0; i < 1000; i++) spring.step(0.25, STEP);
    expect(Math.abs(spring.value - before)).toBeLessThan(1e-12);
    expect(spring.velocity).toBe(0);
  });

  it('clamps to the upper limit and removes wind-up', () => {
    const spring = makeSpring(80, 9, 12, 0, 25 * DEG, -100 * DEG);
    for (let i = 0; i < Math.round(2 / STEP); i++) {
      spring.step(100 * DEG, STEP);
      expect(spring.value).toBeGreaterThanOrEqual(0);
      expect(spring.value).toBeLessThanOrEqual(25 * DEG);
    }
    expect(spring.value).toBeCloseTo(25 * DEG, 9);
    expect(spring.velocity).toBe(0);
  });

  it('clamps to the lower limit and removes wind-up', () => {
    const spring = makeSpring(55, 10, 8, -8 * DEG, 8 * DEG, 0);
    for (let i = 0; i < Math.round(2 / STEP); i++) {
      spring.step(-100 * DEG, STEP);
      expect(spring.value).toBeGreaterThanOrEqual(-8 * DEG);
      expect(spring.value).toBeLessThanOrEqual(8 * DEG);
    }
    expect(spring.value).toBeCloseTo(-8 * DEG, 9);
    expect(spring.velocity).toBe(0);
  });

  it('is stable across the planned parameter and timestep grid', () => {
    const stiffnesses = [55, 70, 80];
    const dampings = [8, 9, 10];
    const steps = [1 / 30, 1 / 60, 1 / 120, 0.1];

    for (const stiffness of stiffnesses) {
      for (const damping of dampings) {
        for (const dt of steps) {
          const spring = makeSpring(stiffness, damping, 12, -1, 1, 1);
          let peak = Math.abs(spring.value);
          let finite = true;
          for (let i = 0; i < 10000; i++) {
            spring.step(0, dt);
            peak = Math.max(peak, Math.abs(spring.value));
            finite =
              finite &&
              Number.isFinite(spring.value) &&
              Number.isFinite(spring.velocity);
          }
          expect(finite).toBe(true);
          expect(peak).toBeLessThanOrEqual(1.001);
        }
      }
    }
  });

  it('settles within two seconds at 60 fps', () => {
    const spring = makeSpring(70, 9, 12, -1, 1, 1);
    let settleTime = Infinity;
    for (let i = 0; i < Math.round(2 / STEP); i++) {
      spring.step(0, STEP);
      if (Math.abs(spring.value) < 0.01 && settleTime === Infinity) {
        settleTime = (i + 1) * STEP;
      }
    }
    expect(settleTime).toBeLessThanOrEqual(2);
    expect(Math.abs(spring.value)).toBeLessThan(0.01);
  });

  it('limits angular velocity', () => {
    const spring = makeSpring(10000, 9, 12, -1, 1, 1);
    spring.step(0, STEP);
    expect(Math.abs(spring.velocity)).toBeLessThanOrEqual(12);
  });

  it('ignores invalid dt and clamps large dt', () => {
    const spring = makeSpring();
    spring.value = 0.3;
    const before = spring.value;
    spring.step(0, 0);
    spring.step(0, -1);
    spring.step(0, Number.NaN);
    expect(spring.value).toBe(before);

    const large = makeSpring();
    const clamped = makeSpring();
    large.value = 0.3;
    clamped.value = 0.3;
    large.step(0, 0.5);
    clamped.step(0, 0.1);
    expect(large.value).toBeCloseTo(clamped.value, 12);
  });

  it('is deterministic for the same input sequence', () => {
    const a = makeSpring();
    const b = makeSpring();
    const targets = [0.1, -0.2, 0.4, -0.4, 0.2, 0];
    for (let i = 0; i < 600; i++) {
      const target = targets[i % targets.length]!;
      expect(a.step(target, STEP)).toBe(b.step(target, STEP));
    }
  });
});
