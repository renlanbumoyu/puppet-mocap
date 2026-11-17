import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ControlBar } from './ControlBar';
import type { SpringMotion } from './RootMotion';

const STEP = 1 / 60;

function motion(ax = 0, az = 0, vx = 0): SpringMotion {
  return {
    velocity: new THREE.Vector3(vx, 0, 0),
    acceleration: new THREE.Vector3(ax, 0, az),
  };
}

describe('ControlBar', () => {
  it('lags behind constant velocity by c·v/k', () => {
    const bar = new ControlBar({ x: 0, y: 0, z: 0 });
    const root = { x: 0, y: 0, z: 0 };
    const v = 1.2;
    for (let i = 0; i < 360; i++) {
      root.x += v * STEP;
      bar.update(STEP, root, motion(0, 0, v));
    }
    const lag = root.x - bar.group.position.x;
    expect(Math.abs(lag - 0.24)).toBeLessThan(0.24 * 0.05);
    expect(bar.group.position.y).toBeCloseTo(1.6, 6);
  });

  it('tilts to atan(a/g) under horizontal acceleration', () => {
    const bar = new ControlBar({ x: 0, y: 0, z: 0 });
    const root = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 360; i++) bar.update(STEP, root, motion(4));
    const theory = (Math.atan(-4 / 9.8) * 180) / Math.PI;
    expect(Math.abs(bar.debugSnapshot().tiltDeg - theory)).toBeLessThan(0.5);
  });

  it('side-tilts under lateral acceleration', () => {
    const bar = new ControlBar({ x: 0, y: 0, z: 0 });
    const root = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 360; i++) bar.update(STEP, root, motion(0, 4));
    const theory = (Math.atan(4 / 9.8) * 180) / Math.PI;
    expect(Math.abs(bar.debugSnapshot().sideDeg - theory)).toBeLessThan(0.5);
  });

  it('clamps tilt to the mechanical limit', () => {
    const bar = new ControlBar({ x: 0, y: 0, z: 0 });
    const root = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 360; i++) bar.update(STEP, root, motion(100));
    expect(bar.debugSnapshot().tiltDeg).toBeLessThanOrEqual(35 + 1e-6);
  });

  it('resets exactly to the suspension anchor', () => {
    const bar = new ControlBar({ x: 0, y: 0, z: 0 });
    for (let i = 0; i < 120; i++) bar.update(STEP, { x: i * 0.01, y: 0, z: 0 }, motion(4, 2, 1));
    const root = { x: 0.5, y: 0.2, z: -0.3 };
    bar.reset(root);
    expect(bar.group.position.x).toBeCloseTo(0.5, 9);
    expect(bar.group.position.y).toBeCloseTo(1.8, 9);
    expect(bar.group.position.z).toBeCloseTo(-0.3, 9);
    expect(bar.group.rotation.x).toBe(0);
    expect(bar.group.rotation.z).toBe(0);
    const snap = bar.debugSnapshot();
    expect(snap.tiltDeg).toBe(0);
    expect(snap.sideDeg).toBe(0);
  });

  it('transforms local anchors into world space', () => {
    const bar = new ControlBar({ x: 0, y: 0, z: 0 });
    const out = new THREE.Vector3();
    bar.anchorWorld({ x: 0.28, y: 0, z: 0 }, out);
    expect(out.x).toBeCloseTo(0.28, 9);
    expect(out.y).toBeCloseTo(1.6, 9);
    expect(out.z).toBeCloseTo(0, 9);
  });

  it('freezes and hides when disabled', () => {
    const bar = new ControlBar({ x: 0, y: 0, z: 0 });
    bar.setEnabled(false);
    const before = bar.group.position.clone();
    bar.update(STEP, { x: 5, y: 0, z: 0 }, motion(4));
    expect(bar.group.position.equals(before)).toBe(true);
    expect(bar.group.visible).toBe(false);
  });

  it('rests behind the root by the behind offset', () => {
    const bar = new ControlBar({ x: 0, y: 0, z: 0 }, { behind: -0.2 });
    expect(bar.group.position.z).toBeCloseTo(-0.2, 9);
    const root = { x: 0, y: 0, z: 0.4 };
    for (let i = 0; i < 240; i++) bar.update(STEP, root, motion());
    expect(bar.group.position.z).toBeCloseTo(0.2, 6);
    bar.reset(root);
    expect(bar.group.position.z).toBeCloseTo(0.2, 9);
  });
});
