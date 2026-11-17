import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createGestureIntent, type GestureKind } from '../gesture/GestureTypes';
import { Locomotion } from '../locomotion/Locomotion';
import { LegSpring } from '../secondary/LegSpring';
import { RootMotion } from '../secondary/RootMotion';
import { setSuspension, SUSPENSION_OFFSET } from '../secondary/suspension';
import { createMarionette } from './createMarionette';
import { validateRig } from './validateRig';

const STEP = 1 / 60;
const MIN_SOLE_Y = 0.02;

function setup(): {
  puppet: ReturnType<typeof createMarionette>;
  locomotion: Locomotion;
  rootMotion: RootMotion;
  legs: LegSpring;
} {
  const puppet = createMarionette();
  expect(validateRig(puppet).errors).toEqual([]);
  setSuspension(puppet.root);
  const locomotion = new Locomotion(puppet.root);
  const rootMotion = new RootMotion(puppet.root);
  const legs = new LegSpring(puppet);
  legs.setPhaseEnabled(false);
  return { puppet, locomotion, rootMotion, legs };
}

function soleY(puppet: ReturnType<typeof createMarionette>, side: 'L' | 'R'): number {
  puppet.root.updateMatrixWorld(true);
  const foot = puppet.bones.get(`foot${side}`)!;
  const box = new THREE.Box3().setFromObject(foot);
  return box.min.y;
}

function simulate(
  ctx: ReturnType<typeof setup>,
  kind: GestureKind,
  seconds: number,
): number {
  const intent = createGestureIntent(kind);
  const frames = Math.round(seconds / STEP);
  let minSole = Infinity;
  for (let i = 0; i < frames; i++) {
    ctx.locomotion.update(STEP, intent);
    ctx.rootMotion.update(STEP);
    ctx.legs.update(STEP, ctx.rootMotion);
    minSole = Math.min(minSole, soleY(ctx.puppet, 'L'), soleY(ctx.puppet, 'R'));
  }
  return minSole;
}

describe('suspended puppet geometry', () => {
  it('keeps both soles above the ground through directional movement', () => {
    const ctx = setup();
    expect(ctx.puppet.root.position.y).toBe(SUSPENSION_OFFSET);
    let minSole = Infinity;
    for (const kind of ['left', 'right', 'up', 'down', 'none'] as GestureKind[]) {
      minSole = Math.min(minSole, simulate(ctx, kind, 3));
    }
    expect(minSole).toBeGreaterThanOrEqual(MIN_SOLE_Y);
  });

  it('clamps descent to the suspension baseline', () => {
    const ctx = setup();
    simulate(ctx, 'down', 4);
    expect(ctx.puppet.root.position.y).toBeCloseTo(SUSPENSION_OFFSET, 6);
    expect(soleY(ctx.puppet, 'L')).toBeGreaterThanOrEqual(MIN_SOLE_Y);
    expect(soleY(ctx.puppet, 'R')).toBeGreaterThanOrEqual(MIN_SOLE_Y);
  });

  it('keeps soles clear under randomized gesture input', () => {
    const ctx = setup();
    let state = 20261117 >>> 0;
    const next = (): number => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
    const kinds: GestureKind[] = ['none', 'left', 'right', 'up', 'down'];
    let minSole = Infinity;
    let kind: GestureKind = 'none';
    for (let i = 0; i < 1800; i++) {
      if (i % 30 === 0) kind = kinds[Math.floor(next() * kinds.length)];
      minSole = Math.min(minSole, simulate(ctx, kind, STEP));
    }
    expect(minSole).toBeGreaterThanOrEqual(MIN_SOLE_Y);
    for (const side of ['L', 'R'] as const) {
      const s = ctx.legs.debugSnapshot().legs[side];
      expect(Math.abs(s.footDeg)).toBeLessThanOrEqual(8 + 1e-6);
      const shin = ctx.puppet.bones.get(`shin${side}`)!;
      const rest = ctx.puppet.restQuaternions.get(`shin${side}`)!;
      const delta = rest.clone().invert().multiply(shin.quaternion);
      expect(Math.abs(delta.y)).toBeLessThan(1e-9);
      expect(Math.abs(delta.z)).toBeLessThan(1e-9);
    }
  });

  it('does not duplicate meshes or reparent bones', () => {
    const ctx = setup();
    let meshCount = 0;
    ctx.puppet.root.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) meshCount += 1;
    });
    const parents = [...ctx.puppet.bones.values()].map((bone) => bone.parent?.name ?? null);
    for (const kind of ['left', 'right', 'up', 'down'] as GestureKind[]) {
      simulate(ctx, kind, 2);
    }
    expect(ctx.puppet.bones.size).toBe(60);
    expect([...ctx.puppet.bones.values()].map((bone) => bone.parent?.name ?? null)).toEqual(parents);
    let afterMeshCount = 0;
    ctx.puppet.root.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) afterMeshCount += 1;
    });
    expect(afterMeshCount).toBe(meshCount);
  });

  it('bends the knees backward into the hang pose', () => {
    const ctx = setup();
    ctx.puppet.root.updateMatrixWorld(true);
    const foot = ctx.puppet.bones.get('footL')!;
    const restZ = foot.getWorldPosition(new THREE.Vector3()).z;
    const zero = { velocity: new THREE.Vector3(), acceleration: new THREE.Vector3() };
    for (let i = 0; i < 120; i++) ctx.legs.update(STEP, zero);
    ctx.puppet.root.updateMatrixWorld(true);
    const hangZ = foot.getWorldPosition(new THREE.Vector3()).z;
    expect(hangZ).toBeLessThan(restZ - 0.05);
    expect(soleY(ctx.puppet, 'L')).toBeGreaterThanOrEqual(MIN_SOLE_Y);
    expect(soleY(ctx.puppet, 'R')).toBeGreaterThanOrEqual(MIN_SOLE_Y);
  });
});
