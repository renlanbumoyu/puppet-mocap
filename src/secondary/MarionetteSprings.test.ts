import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createMarionette } from '../puppet/createMarionette';
import { MarionetteSprings } from '../puppet/MarionetteSprings';
import { validateRig } from '../puppet/validateRig';
import type { SpringMotion } from './RootMotion';

const STEP = 1 / 60;
const ZERO: SpringMotion = {
  velocity: new THREE.Vector3(),
  acceleration: new THREE.Vector3(),
};

function makeMotion(x = 0, y = 0, z = 0): SpringMotion {
  return {
    velocity: new THREE.Vector3(x, y, z),
    acceleration: new THREE.Vector3(),
  };
}

function setup(): {
  puppet: ReturnType<typeof createMarionette>;
  springs: MarionetteSprings;
} {
  const puppet = createMarionette();
  const springs = new MarionetteSprings(puppet);
  springs.setWindEnabled(false);
  return { puppet, springs };
}

function run(springs: MarionetteSprings, motion: SpringMotion, seconds: number): void {
  const frames = Math.round(seconds / STEP);
  for (let i = 0; i < frames; i++) springs.update(STEP, motion);
}

function tailDirection(
  puppet: ReturnType<typeof createMarionette>,
  side: 'L' | 'R',
): THREE.Vector3 {
  puppet.root.updateMatrixWorld(true);
  const b2 = puppet.bones.get(`scarfTail${side}2`)!;
  const b3 = puppet.bones.get(`scarfTail${side}3`)!;
  return b3
    .getWorldPosition(new THREE.Vector3())
    .sub(b2.getWorldPosition(new THREE.Vector3()))
    .normalize();
}

function randomMotion(seed: number): SpringMotion {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return {
    velocity: new THREE.Vector3((next() - 0.5) * 4, (next() - 0.5) * 4, (next() - 0.5) * 4),
    acceleration: new THREE.Vector3((next() - 0.5) * 20, (next() - 0.5) * 20, (next() - 0.5) * 20),
  };
}

describe('MarionetteSprings inertia', () => {
  it('lags opposite to horizontal velocity', () => {
    const { puppet, springs } = setup();
    run(springs, ZERO, 1);
    const base = tailDirection(puppet, 'L');

    springs.reset();
    run(springs, makeMotion(1.2), 1);
    const lag = tailDirection(puppet, 'L');

    expect(lag.x).toBeLessThan(base.x - 1e-4);
  });

  it('returns the ring to rest when wind and motion are disabled', () => {
    const { puppet, springs } = setup();
    run(springs, ZERO, 2);
    const ring = puppet.ringSpring!;
    expect(ring.bone.quaternion.angleTo(ring.restQuat)).toBeLessThan(1e-6);
    expect(ring.velocity.length()).toBeLessThan(1e-6);
  });

  it('restores rest quaternions and zero velocity on reset', () => {
    const { puppet, springs } = setup();
    for (let i = 0; i < 120; i++) springs.update(STEP, randomMotion(i + 1));
    springs.reset();

    for (const chain of puppet.springs) {
      for (const spring of chain.springs) {
        expect(spring.bone.quaternion.angleTo(spring.restQuat)).toBeLessThan(1e-9);
        expect(spring.velocity.length()).toBe(0);
      }
    }
    const ring = puppet.ringSpring!;
    expect(ring.bone.quaternion.angleTo(ring.restQuat)).toBeLessThan(1e-9);
    expect(ring.velocity.length()).toBe(0);
  });

  it('keeps rig structure and finite quaternions under random motion', () => {
    const { puppet, springs } = setup();
    expect(validateRig(puppet).errors).toEqual([]);

    let meshCount = 0;
    puppet.root.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) meshCount += 1;
    });
    const parents = [...puppet.bones.values()].map((bone) => bone.parent?.name ?? null);

    for (let i = 0; i < 1000; i++) {
      springs.update(STEP, randomMotion(i + 1));
      for (const chain of puppet.springs) {
        for (const spring of chain.springs) {
          const q = spring.bone.quaternion;
          expect(Number.isFinite(q.x + q.y + q.z + q.w)).toBe(true);
        }
      }
    }

    expect(puppet.bones.size).toBe(60);
    expect([...puppet.bones.values()].map((bone) => bone.parent?.name ?? null)).toEqual(parents);
    let afterMeshCount = 0;
    puppet.root.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) afterMeshCount += 1;
    });
    expect(afterMeshCount).toBe(meshCount);
    expect(validateRig(puppet).errors).toEqual([]);
  });
});
