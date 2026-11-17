import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createMarionette } from '../puppet/createMarionette';
import { validateRig } from '../puppet/validateRig';
import { ControlBar } from './ControlBar';
import { RootMotion } from './RootMotion';
import { StringSet } from './StringSet';
import { setSuspension } from './suspension';

const STEP = 1 / 60;

function setup(): {
  puppet: ReturnType<typeof createMarionette>;
  bar: ControlBar;
  rootMotion: RootMotion;
  strings: StringSet;
} {
  const puppet = createMarionette();
  expect(validateRig(puppet).errors).toEqual([]);
  setSuspension(puppet.root);
  const bar = new ControlBar(puppet.root.position);
  const rootMotion = new RootMotion(puppet.root);
  const strings = new StringSet(puppet, bar);
  return { puppet, bar, rootMotion, strings };
}

function simulate(ctx: ReturnType<typeof setup>, frames: number): void {
  for (let i = 0; i < frames; i++) {
    ctx.puppet.root.position.x = Math.sin(i * 0.05) * 0.6;
    ctx.puppet.root.position.y = 0.05 + Math.max(0, Math.sin(i * 0.03)) * 0.3;
    ctx.rootMotion.update(STEP);
    ctx.bar.update(STEP, ctx.puppet.root.position, ctx.rootMotion);
    ctx.strings.update(STEP);
  }
  ctx.puppet.root.updateMatrixWorld(true);
}

describe('StringSet', () => {
  it('builds one line per default attach', () => {
    const { strings } = setup();
    expect(strings.entries).toHaveLength(8);
    expect(strings.group.children).toHaveLength(8);
  });

  it('keeps left/right strings on the same side (no crossing)', () => {
    const ctx = setup();
    ctx.bar.reset(ctx.puppet.root.position);
    ctx.strings.reset();
    ctx.puppet.root.updateMatrixWorld(true);
    const top = new THREE.Vector3();
    const bottom = new THREE.Vector3();
    for (const entry of ctx.strings.entries) {
      if (!/[LR]$/.test(entry.config.name)) continue;
      ctx.bar.anchorWorld(entry.config.barLocal, top);
      entry.bone.getWorldPosition(bottom);
      expect(Math.sign(top.x)).toBe(Math.sign(bottom.x));
    }
  });

  it('pins endpoints exactly to bar anchors and bones', () => {
    const ctx = setup();
    simulate(ctx, 120);
    const top = new THREE.Vector3();
    const bottom = new THREE.Vector3();
    for (const entry of ctx.strings.entries) {
      ctx.bar.anchorWorld(entry.config.barLocal, top);
      entry.bone.getWorldPosition(bottom);
      const pts = entry.rope.renderPoints();
      const first = pts[0];
      const last = pts[pts.length - 1];
      expect(Math.hypot(first.x - top.x, first.y - top.y, first.z - top.z)).toBeLessThan(1e-6);
      expect(Math.hypot(last.x - bottom.x, last.y - bottom.y, last.z - bottom.z)).toBeLessThan(1e-6);
    }
  });

  it('does not mutate rig structure', () => {
    const ctx = setup();
    let meshCount = 0;
    ctx.puppet.root.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) meshCount += 1;
    });
    const parents = [...ctx.puppet.bones.values()].map((bone) => bone.parent?.name ?? null);
    simulate(ctx, 240);
    expect(ctx.puppet.bones.size).toBe(60);
    expect([...ctx.puppet.bones.values()].map((bone) => bone.parent?.name ?? null)).toEqual(parents);
    let afterMeshCount = 0;
    ctx.puppet.root.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) afterMeshCount += 1;
    });
    expect(afterMeshCount).toBe(meshCount);
  });

  it('resets ropes to the seeded rest line', () => {
    const ctx = setup();
    simulate(ctx, 120);
    ctx.strings.reset();
    for (const entry of ctx.strings.entries) {
      expect(entry.rope.maxResidual).toBe(0);
    }
  });

  it('freezes and hides when disabled', () => {
    const ctx = setup();
    simulate(ctx, 60);
    ctx.strings.setEnabled(false);
    const before = ctx.strings.entries[0].rope.renderPoints();
    ctx.strings.update(STEP);
    expect(ctx.strings.group.visible).toBe(false);
    expect(ctx.strings.entries[0].rope.renderPoints()).toEqual(before);
  });

  it('propagates render resolution to line materials', () => {
    const { strings } = setup();
    strings.setResolution(800, 600);
    for (const entry of strings.entries) {
      expect(entry.material.resolution.x).toBe(800);
      expect(entry.material.resolution.y).toBe(600);
    }
  });
});
