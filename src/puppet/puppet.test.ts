import { describe, expect, it } from 'vitest';
import { createMarionette } from './createMarionette';
import { validateRig } from './validateRig';
import { MarionetteSprings } from './MarionetteSprings';

describe('程序化木偶 rig', () => {
  it('生成 60 根骨骼并通过契约自检', () => {
    const puppet = createMarionette();
    const result = validateRig(puppet);

    expect(result.errors).toEqual([]);
    expect(result.stats.bones).toBe(60);
    expect(puppet.bones.size).toBe(60);
    expect(puppet.bones.has('pinky1L')).toBe(false);
    expect(puppet.skinnedMeshes).toHaveLength(4);
    expect(puppet.springs).toHaveLength(2);
    expect(puppet.ringSpring).not.toBeNull();
    expect(result.stats.drawCalls).toBeLessThanOrEqual(50);
  });

  it('弹簧关闭时所有弹簧骨骼回到静止四元数', () => {
    const puppet = createMarionette();
    const springs = new MarionetteSprings(puppet);
    springs.setEnabled(false);

    for (const chain of puppet.springs) {
      for (const bone of chain.springs) {
        expect(bone.bone.quaternion.angleTo(bone.restQuat)).toBeLessThan(1e-6);
      }
    }
    expect(puppet.ringSpring!.bone.quaternion.angleTo(puppet.ringSpring!.restQuat)).toBeLessThan(1e-6);
  });
});
