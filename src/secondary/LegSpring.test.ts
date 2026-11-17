import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createMarionette } from '../puppet/createMarionette';
import { validateRig } from '../puppet/validateRig';
import { LegSpring } from './LegSpring';
import { LEG_LIMITS } from './LegTargets';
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

function setup(phaseEnabled = false): {
  puppet: ReturnType<typeof createMarionette>;
  legs: LegSpring;
} {
  const puppet = createMarionette();
  const legs = new LegSpring(puppet);
  legs.setPhaseEnabled(phaseEnabled);
  return { puppet, legs };
}

function run(legs: LegSpring, motion: SpringMotion, seconds: number, step = STEP): void {
  const frames = Math.round(seconds / step);
  for (let i = 0; i < frames; i++) legs.update(step, motion);
}

function localDelta(
  puppet: ReturnType<typeof createMarionette>,
  name: string,
): THREE.Quaternion {
  const rest = puppet.restQuaternions.get(name)!;
  const bone = puppet.bones.get(name)!;
  return rest.clone().invert().multiply(bone.quaternion);
}

function randomMotion(seed: number): SpringMotion {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return {
    velocity: new THREE.Vector3((next() - 0.5) * 6, (next() - 0.5) * 6, (next() - 0.5) * 6),
    acceleration: new THREE.Vector3((next() - 0.5) * 30, (next() - 0.5) * 30, (next() - 0.5) * 30),
  };
}

describe('LegSpring', () => {
  it('settles to the resting knee bend with no motion', () => {
    const { legs } = setup();
    run(legs, ZERO, 2);
    const { L } = legs.debugSnapshot().legs;
    expect(Math.abs(L.pitchDeg)).toBeLessThan(0.01);
    expect(Math.abs(L.rollDeg)).toBeLessThan(0.01);
    expect(L.kneeDeg).toBeCloseTo(3, 1);
    expect(L.footDeg).toBeCloseTo(-2.55, 1);
  });

  it('follows the documented velocity signs', () => {
    const forward = setup();
    run(forward.legs, makeMotion(0, 0, 1.2), 1);
    expect(forward.legs.debugSnapshot().legs.L.pitchDeg).toBeGreaterThan(5);

    const sideways = setup();
    run(sideways.legs, makeMotion(1.2), 1);
    expect(sideways.legs.debugSnapshot().legs.L.rollDeg).toBeLessThan(-3);

    const falling = setup();
    run(falling.legs, ZERO, 1);
    const restKnee = falling.legs.debugSnapshot().legs.L.kneeDeg;
    run(falling.legs, makeMotion(0, -1), 1);
    expect(falling.legs.debugSnapshot().legs.L.kneeDeg).toBeGreaterThan(restKnee + 2);
  });

  it('clamps every joint under extreme motion', () => {
    const { legs } = setup();
    const extreme: SpringMotion = {
      velocity: new THREE.Vector3(100, -100, 100),
      acceleration: new THREE.Vector3(100, -100, 100),
    };
    run(legs, extreme, 3);
    for (const side of ['L', 'R'] as const) {
      const s = legs.debugSnapshot().legs[side];
      expect(Math.abs(s.pitchDeg)).toBeLessThanOrEqual(THREE.MathUtils.radToDeg(LEG_LIMITS.maxPitch) + 1e-6);
      expect(Math.abs(s.rollDeg)).toBeLessThanOrEqual(THREE.MathUtils.radToDeg(LEG_LIMITS.maxRoll) + 1e-6);
      expect(s.kneeDeg).toBeGreaterThanOrEqual(-1e-6);
      expect(s.kneeDeg).toBeLessThanOrEqual(THREE.MathUtils.radToDeg(LEG_LIMITS.maxKnee) + 1e-6);
      expect(Math.abs(s.footDeg)).toBeLessThanOrEqual(THREE.MathUtils.radToDeg(LEG_LIMITS.maxFoot) + 1e-6);
    }
  });

  it('restores exact rest pose on reset', () => {
    const { puppet, legs } = setup();
    for (let i = 0; i < 120; i++) legs.update(STEP, randomMotion(i + 1));
    legs.reset();
    for (const name of ['thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR']) {
      const rest = puppet.restQuaternions.get(name)!;
      const bone = puppet.bones.get(name)!;
      expect(bone.quaternion.angleTo(rest)).toBeLessThan(1e-9);
    }
    const snapshot = legs.debugSnapshot();
    expect(snapshot.time).toBe(0);
    for (const side of ['L', 'R'] as const) {
      const s = snapshot.legs[side];
      expect(s.pitchDeg).toBe(0);
      expect(s.rollDeg).toBe(0);
      expect(s.kneeDeg).toBe(0);
      expect(s.footDeg).toBe(0);
    }
  });

  it('keeps shin and foot rotation pure X', () => {
    const { puppet, legs } = setup();
    for (let i = 0; i < 300; i++) legs.update(STEP, randomMotion(i + 7));
    for (const side of ['L', 'R'] as const) {
      const shin = localDelta(puppet, `shin${side}`);
      const foot = localDelta(puppet, `foot${side}`);
      expect(Math.abs(shin.y)).toBeLessThan(1e-9);
      expect(Math.abs(shin.z)).toBeLessThan(1e-9);
      expect(Math.abs(foot.y)).toBeLessThan(1e-9);
      expect(Math.abs(foot.z)).toBeLessThan(1e-9);
    }
  });

  it('desynchronizes left and right knees when phase is enabled', () => {
    const { legs } = setup(true);
    run(legs, makeMotion(0, 0, 1.2), 1);
    const { L, R } = legs.debugSnapshot().legs;
    expect(Math.abs(L.kneeDeg - R.kneeDeg)).toBeGreaterThan(0.1);
  });

  it('keeps rig structure and finite quaternions under random motion', () => {
    const { puppet, legs } = setup();
    expect(validateRig(puppet).errors).toEqual([]);
    let meshCount = 0;
    puppet.root.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) meshCount += 1;
    });
    const parents = [...puppet.bones.values()].map((bone) => bone.parent?.name ?? null);

    for (let i = 0; i < 1000; i++) {
      legs.update(STEP, randomMotion(i + 1));
      for (const name of ['thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR']) {
        const q = puppet.bones.get(name)!.quaternion;
        expect(Number.isFinite(q.x + q.y + q.z + q.w)).toBe(true);
      }
    }

    expect(puppet.bones.size).toBe(60);
    expect([...puppet.bones.values()].map((bone) => bone.parent?.name ?? null)).toEqual(parents);
    let afterMeshCount = 0;
    puppet.root.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) afterMeshCount += 1;
    });
    expect(afterMeshCount).toBe(meshCount);
  });

  it('is robust to frame rate', () => {
    const motion = makeMotion(0.6, -0.4, 1.2);
    const slow = setup();
    run(slow.legs, motion, 1, 1 / 30);
    const fast = setup();
    run(fast.legs, motion, 1, 1 / 240);
    const a = slow.legs.debugSnapshot().legs.L;
    const b = fast.legs.debugSnapshot().legs.L;
    expect(Math.abs(a.pitchDeg - b.pitchDeg)).toBeLessThan(2);
    expect(Math.abs(a.rollDeg - b.rollDeg)).toBeLessThan(2);
    expect(Math.abs(a.kneeDeg - b.kneeDeg)).toBeLessThan(2);
    expect(Math.abs(a.footDeg - b.footDeg)).toBeLessThan(2);
  });
});
