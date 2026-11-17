import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RootMotion } from './RootMotion';

const STEP = 1 / 60;

function make(): { root: THREE.Object3D; motion: RootMotion } {
  const root = new THREE.Object3D();
  return { root, motion: new RootMotion(root) };
}

describe('RootMotion', () => {
  it('starts with zero velocity and acceleration', () => {
    const { motion } = make();
    motion.update(STEP);
    expect(motion.velocity.length()).toBe(0);
    expect(motion.acceleration.length()).toBe(0);
  });

  it('tracks constant velocity and decays acceleration', () => {
    const { root, motion } = make();
    motion.update(STEP);
    for (let i = 0; i < 60; i++) {
      root.position.x += 1.2 * STEP;
      motion.update(STEP);
    }
    expect(motion.velocity.x).toBeCloseTo(1.2, 6);
    expect(Math.abs(motion.acceleration.x)).toBeLessThan(0.05);
  });

  it('clears state after reset', () => {
    const { root, motion } = make();
    motion.update(STEP);
    root.position.x = 0.5;
    motion.update(STEP);
    motion.reset();
    motion.update(STEP);
    expect(motion.velocity.length()).toBe(0);
    expect(motion.acceleration.length()).toBe(0);
  });

  it('clamps speed after a teleport', () => {
    const { root, motion } = make();
    motion.update(STEP);
    root.position.x = 100;
    motion.update(STEP);
    expect(motion.velocity.length()).toBeLessThanOrEqual(5);
  });

  it('clamps acceleration after a velocity jump', () => {
    const { root, motion } = make();
    motion.update(STEP);
    root.position.x = 1.2 * STEP;
    motion.update(STEP);
    root.position.x += 100;
    motion.update(STEP);
    expect(motion.acceleration.length()).toBeLessThanOrEqual(20);
  });

  it('ignores invalid dt', () => {
    const { root, motion } = make();
    motion.update(STEP);
    root.position.x = 1;
    motion.update(0);
    motion.update(-1);
    motion.update(Number.NaN);
    expect(motion.velocity.length()).toBe(0);
  });
});
