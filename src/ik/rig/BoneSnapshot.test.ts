import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BoneSnapshot } from '../index';

const makeRig = () => {
  const root = new THREE.Bone();
  root.name = 'root';

  const thigh = new THREE.Bone();
  thigh.name = 'thighL';
  thigh.position.set(1, 0, 0);
  root.add(thigh);

  const shin = new THREE.Bone();
  shin.name = 'shinL';
  shin.position.set(0, -1, 0);
  thigh.add(shin);

  root.updateMatrixWorld(true);
  return { root, thigh, shin };
};

describe('BoneSnapshot', () => {
  it('collects bones, reports missing names, and exposes bone lookups', () => {
    const { root, thigh, shin } = makeRig();
    const snapshot = new BoneSnapshot(root, ['thighL', 'shinL', 'missing']);

    expect(snapshot.has('thighL')).toBe(true);
    expect(snapshot.bone('thighL')).toBe(thigh);
    expect(snapshot.bone('shinL')).toBe(shin);
    expect(snapshot.bone('missing')).toBeUndefined();
    expect(snapshot.missing()).toEqual(['missing']);
  });

  it('snapshots T-pose local/world quaternions and starts currentDelta at identity', () => {
    const { root, thigh } = makeRig();
    root.quaternion.setFromEuler(new THREE.Euler(0.2, -0.3, 0.1));
    root.updateMatrixWorld(true);

    const snapshot = new BoneSnapshot(root, ['thighL', 'shinL']);
    const thighState = snapshot.state('thighL');
    const shinState = snapshot.state('shinL');
    expect(thighState).toBeDefined();
    expect(shinState).toBeDefined();

    expect(thighState!.initialLocal.equals(thigh.quaternion)).toBe(true);
    const expectedWorld = thigh.getWorldQuaternion(new THREE.Quaternion());
    expect(thighState!.initialWorld.angleTo(expectedWorld)).toBeLessThan(1e-6);
    expect(thighState!.currentDelta.equals(new THREE.Quaternion())).toBe(true);
    expect(shinState!.currentDelta.equals(new THREE.Quaternion())).toBe(true);
    expect(thighState!.currentDelta).not.toBe(shinState!.currentDelta);
  });

  it('keeps the snapshot immutable when bones move afterwards', () => {
    const { root, thigh } = makeRig();
    const snapshot = new BoneSnapshot(root, ['thighL']);
    const state = snapshot.state('thighL')!;
    const before = state.initialLocal.clone();

    thigh.quaternion.setFromEuler(new THREE.Euler(0.5, 0.4, 0.3));
    expect(state.initialLocal.equals(before)).toBe(true);
    expect(state.currentDelta.equals(new THREE.Quaternion())).toBe(true);
  });

  it('returns normalized world directions and falls back for missing bones', () => {
    const { root } = makeRig();
    const snapshot = new BoneSnapshot(root, ['thighL', 'shinL']);

    const dir = snapshot.worldDir('thighL', 'shinL');
    expect(dir.x).toBeCloseTo(0, 12);
    expect(dir.y).toBeCloseTo(-1, 12);
    expect(dir.z).toBeCloseTo(0, 12);

    const fallback = snapshot.worldDir('missing', 'shinL');
    expect(fallback.x).toBe(0);
    expect(fallback.y).toBe(1);
    expect(fallback.z).toBe(0);
  });
});