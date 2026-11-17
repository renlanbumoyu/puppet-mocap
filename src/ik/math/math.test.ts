import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  alignTwoVectors,
  axisToVec3,
  convertLandmark,
  getWorldDir,
  isQuaternionValid,
  isVectorValid,
  safeNormalize,
  smoothstep,
  smootherstep,
  snapToCardinal,
  worldTposeDeltaToLocal,
} from '../index';

const expectVec = (actual: THREE.Vector3, x: number, y: number, z: number, precision = 6) => {
  expect(actual.x).toBeCloseTo(x, precision);
  expect(actual.y).toBeCloseTo(y, precision);
  expect(actual.z).toBeCloseTo(z, precision);
};

const expectQuatMaps = (
  q: THREE.Quaternion,
  from: THREE.Vector3,
  to: THREE.Vector3,
  precision = 6,
) => {
  const actual = from.clone().applyQuaternion(q);
  expect(actual.distanceTo(to)).toBeLessThan(10 ** -precision);
};

describe('isVectorValid / safeNormalize', () => {
  it('rejects zero, NaN and null vectors', () => {
    expect(isVectorValid(new THREE.Vector3(1, 2, 3))).toBe(true);
    expect(isVectorValid(new THREE.Vector3(0, 0, 0))).toBe(false);
    expect(isVectorValid(new THREE.Vector3(NaN, 1, 0))).toBe(false);
    expect(isVectorValid(null as unknown as THREE.Vector3)).toBe(false);
  });

  it('normalizes a normal vector without mutating the input', () => {
    const input = new THREE.Vector3(2, 0, 0);
    const result = safeNormalize(input);
    expectVec(result, 1, 0, 0);
    expectVec(input, 2, 0, 0);
  });

  it('falls back to up for zero and invalid vectors', () => {
    expectVec(safeNormalize(new THREE.Vector3(0, 0, 0)), 0, 1, 0);
    expectVec(safeNormalize(new THREE.Vector3(Number.NaN, 0, 0)), 0, 1, 0);
  });
});

describe('isQuaternionValid / axisToVec3', () => {
  it('validates quaternions', () => {
    expect(isQuaternionValid(new THREE.Quaternion())).toBe(true);
    expect(isQuaternionValid(new THREE.Quaternion(NaN, 0, 0, 1))).toBe(false);
    expect(isQuaternionValid(null as unknown as THREE.Quaternion)).toBe(false);
  });

  it('converts axis tuples', () => {
    expect(axisToVec3(null)).toBeNull();
    const v = axisToVec3([1, -2, 3]);
    expect(v).not.toBeNull();
    expectVec(v as THREE.Vector3, 1, -2, 3);
  });
});

describe('convertLandmark', () => {
  it('maps MediaPipe coordinates as (x, -y, -z)', () => {
    const v = convertLandmark({ x: 0.25, y: 0.5, z: -0.75, visibility: 0.9 });
    expect(v).not.toBeNull();
    expectVec(v as THREE.Vector3, 0.25, -0.5, 0.75);
  });

  it('keeps a zero vector valid', () => {
    const v = convertLandmark({ x: 0, y: 0, z: 0, visibility: 1 });
    expect(v).not.toBeNull();
    expectVec(v as THREE.Vector3, 0, 0, 0);
  });

  it('returns null for null or NaN coordinates', () => {
    expect(convertLandmark(null as unknown as { x: number; y: number; z: number; visibility: number })).toBeNull();
    expect(convertLandmark({ x: NaN, y: 0, z: 0, visibility: 1 })).toBeNull();
    expect(
      convertLandmark({ x: null, y: 0, z: 0, visibility: 1 } as unknown as {
        x: number;
        y: number;
        z: number;
        visibility: number;
      }),
    ).toBeNull();
  });
});

describe('smoothstep / smootherstep', () => {
  it('saturates outside the range and interpolates in the middle', () => {
    expect(smoothstep(-1, 0, 1)).toBe(0);
    expect(smoothstep(2, 0, 1)).toBe(1);
    expect(smoothstep(0.5, 0, 1)).toBeCloseTo(0.5, 10);
    expect(smootherstep(-1, 0, 1)).toBe(0);
    expect(smootherstep(2, 0, 1)).toBe(1);
    expect(smootherstep(0.5, 0, 1)).toBeCloseTo(0.5, 10);
  });

  it('keeps the 6th-order smootherstep below smoothstep in the lower half', () => {
    expect(smootherstep(0.25, 0, 1)).toBeLessThan(smoothstep(0.25, 0, 1));
    expect(smootherstep(0.75, 0, 1)).toBeGreaterThan(smoothstep(0.75, 0, 1));
  });
});

describe('snapToCardinal', () => {
  it('snaps to the dominant axis and preserves sign', () => {
    expectVec(snapToCardinal(new THREE.Vector3(0.9, 0.1, 0.1)), 1, 0, 0);
    expectVec(snapToCardinal(new THREE.Vector3(-0.9, -0.1, -0.1)), -1, 0, 0);
    expectVec(snapToCardinal(new THREE.Vector3(0.1, 0.9, 0.1)), 0, 1, 0);
    expectVec(snapToCardinal(new THREE.Vector3(0.1, -0.9, 0.1)), 0, -1, 0);
    expectVec(snapToCardinal(new THREE.Vector3(0.1, 0.1, 0.9)), 0, 0, 1);
    expectVec(snapToCardinal(new THREE.Vector3(0.1, 0.1, -0.9)), 0, 0, -1);
  });

  it('keeps the existing tie-breaking order (X, then Y, then Z)', () => {
    expectVec(snapToCardinal(new THREE.Vector3(0.6, 0.6, 0)), 1, 0, 0);
  });
});

describe('alignTwoVectors', () => {
  it('returns identity when both pairs already match', () => {
    const q = alignTwoVectors(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 1, 0),
    );
    expect(q.angleTo(new THREE.Quaternion())).toBeLessThan(1e-10);
  });

  it('maps both constrained directions', () => {
    const fromA = new THREE.Vector3(1, 0, 0);
    const fromB = new THREE.Vector3(0, 1, 0);
    const toA = new THREE.Vector3(0, 1, 0);
    const toB = new THREE.Vector3(-1, 0, 0);
    const q = alignTwoVectors(fromA, fromB, toA, toB);
    expectQuatMaps(q, fromA, toA);
    expectQuatMaps(q, fromB, toB);
    expect(q.length()).toBeCloseTo(1, 10);
  });

  it('maps a second orthogonal frame', () => {
    const fromA = new THREE.Vector3(0, 1, 0);
    const fromB = new THREE.Vector3(0, 0, 1);
    const toA = new THREE.Vector3(0, 0, 1);
    const toB = new THREE.Vector3(1, 0, 0);
    const q = alignTwoVectors(fromA, fromB, toA, toB);
    expectQuatMaps(q, fromA, toA);
    expectQuatMaps(q, fromB, toB);
  });
});

describe('getWorldDir', () => {
  it('returns the normalized parent-to-child world direction', () => {
    const parent = new THREE.Bone();
    const child = new THREE.Bone();
    parent.position.set(1, 2, 3);
    child.position.set(0, 2, 0);
    parent.add(child);
    parent.updateMatrixWorld(true);
    expectVec(getWorldDir(parent, child), 0, 1, 0);
  });

  it('falls back to up for coincident bones', () => {
    const parent = new THREE.Bone();
    const child = new THREE.Bone();
    parent.add(child);
    parent.updateMatrixWorld(true);
    expectVec(getWorldDir(parent, child), 0, 1, 0);
  });
});

describe('worldTposeDeltaToLocal', () => {
  it('produces a local delta whose world result is D * W0', () => {
    const parent = new THREE.Bone();
    parent.position.set(1, -2, 0.5);
    parent.quaternion.setFromEuler(new THREE.Euler(0.3, -0.2, 0.1));

    const bone = new THREE.Bone();
    bone.position.set(0.1, 0.2, 0.3);
    bone.quaternion.setFromEuler(new THREE.Euler(0.2, 0.4, -0.1));
    parent.add(bone);
    parent.updateMatrixWorld(true);

    const initLocal = bone.quaternion.clone();
    const initWorld = bone.getWorldQuaternion(new THREE.Quaternion());
    const worldDelta = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5, -0.3, 0.2));

    const localDelta = worldTposeDeltaToLocal(bone, worldDelta, initLocal, initWorld);
    bone.quaternion.copy(initLocal).multiply(localDelta);
    bone.updateMatrixWorld(true);

    const actualWorld = bone.getWorldQuaternion(new THREE.Quaternion());
    const expectedWorld = new THREE.Quaternion().multiplyQuaternions(worldDelta, initWorld);
    expect(actualWorld.angleTo(expectedWorld)).toBeLessThan(1e-10);
  });
});