import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createGestureIntent, type GestureKind } from '../gesture/GestureTypes';
import { Locomotion } from './Locomotion';

const STEP = 1 / 60;

function run(locomotion: Locomotion, kind: GestureKind, seconds: number): void {
  const frames = Math.round(seconds / STEP);
  for (let i = 0; i < frames; i++) {
    locomotion.update(STEP, createGestureIntent(kind));
  }
}

function makeLocomotion(): { root: THREE.Object3D; locomotion: Locomotion } {
  const root = new THREE.Object3D();
  return { root, locomotion: new Locomotion(root) };
}

describe('Locomotion', () => {
  it('maps the four intents to the expected root axes', () => {
    const { root, locomotion } = makeLocomotion();

    run(locomotion, 'left', 0.5);
    expect(root.position.x).toBeLessThan(0);
    expect(root.position.y).toBeCloseTo(0, 6);

    locomotion.reset();
    run(locomotion, 'right', 0.5);
    expect(root.position.x).toBeGreaterThan(0);
    expect(root.position.y).toBeCloseTo(0, 6);

    locomotion.reset();
    run(locomotion, 'up', 0.5);
    expect(root.position.x).toBeCloseTo(0, 6);
    expect(root.position.y).toBeGreaterThan(0);

    locomotion.reset();
    run(locomotion, 'down', 0.5);
    expect(root.position.x).toBeCloseTo(0, 6);
    expect(root.position.y).toBeCloseTo(0, 6);
  });

  it('decelerates to a stop after release', () => {
    const { root, locomotion } = makeLocomotion();
    run(locomotion, 'left', 0.4);
    const releasedAt = root.position.x;
    run(locomotion, 'none', 0.8);
    const stoppedAt = root.position.x;

    expect(locomotion.state.vx).toBe(0);
    expect(stoppedAt).toBeLessThan(releasedAt);
    run(locomotion, 'none', 0.5);
    expect(root.position.x).toBeCloseTo(stoppedAt, 6);
  });

  it('clamps horizontal movement to the stage radius', () => {
    const { root, locomotion } = makeLocomotion();

    run(locomotion, 'left', 4);
    expect(root.position.x).toBeCloseTo(-locomotion.settings.stageRadius, 6);
    expect(locomotion.state.vx).toBe(0);

    run(locomotion, 'right', 4);
    expect(root.position.x).toBeCloseTo(locomotion.settings.stageRadius, 6);
  });

  it('clamps vertical movement between ground and max height', () => {
    const { root, locomotion } = makeLocomotion();

    run(locomotion, 'up', 4);
    expect(root.position.y).toBeCloseTo(locomotion.settings.maxHeight, 6);
    expect(locomotion.state.vy).toBe(0);

    run(locomotion, 'down', 4);
    expect(root.position.y).toBeCloseTo(0, 6);
    expect(locomotion.state.vy).toBe(0);

    run(locomotion, 'down', 1);
    expect(root.position.y).toBeCloseTo(0, 6);
  });

  it('resets to the initial root position and clears velocity', () => {
    const root = new THREE.Object3D();
    root.position.set(0.3, 0.2, -0.4);
    const locomotion = new Locomotion(root);

    run(locomotion, 'right', 0.5);
    run(locomotion, 'up', 0.5);
    locomotion.reset();

    expect(root.position.x).toBeCloseTo(0.3, 6);
    expect(root.position.y).toBeCloseTo(0.2, 6);
    expect(root.position.z).toBeCloseTo(-0.4, 6);
    expect(locomotion.state.vx).toBe(0);
    expect(locomotion.state.vy).toBe(0);
  });
});
