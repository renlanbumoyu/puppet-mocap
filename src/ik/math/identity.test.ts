import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { IDENTITY_QUAT } from './quat';
import { QuatPool } from '../../motion/scratch';

describe('IDENTITY_QUAT', () => {
  it('is a frozen identity quaternion', () => {
    expect(IDENTITY_QUAT.x).toBe(0);
    expect(IDENTITY_QUAT.y).toBe(0);
    expect(IDENTITY_QUAT.z).toBe(0);
    expect(IDENTITY_QUAT.w).toBe(1);
    expect(Object.isFrozen(IDENTITY_QUAT)).toBe(true);
  });

  it('is not affected by pool reuse', () => {
    const pool = new QuatPool(2);
    const dirty = pool.q();
    dirty.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);

    pool.reset();
    const reused = pool.q();

    expect(reused).toBe(dirty);
    expect(reused.w).not.toBeCloseTo(1, 6);
    expect(IDENTITY_QUAT.w).toBe(1);
  });
});