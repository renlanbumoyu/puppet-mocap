import * as THREE from 'three';
import { getWorldDir } from '../math/vec';

export interface BoneState {
  bone: THREE.Bone;
  initialLocal: THREE.Quaternion;
  initialWorld: THREE.Quaternion;
  currentDelta: THREE.Quaternion;
}

/**
 * 被动骨骼快照。
 *
 * 只负责：
 * - 按名字收集骨骼；
 * - 记录 T-pose 下的 local / world 四元数；
 * - 为每根骨骼维护一个单位 currentDelta；
 * - 提供 worldDir 查询。
 *
 * 不负责 apply、slerp、暖机、phase、store，也不缓存每帧的父级世界四元数。
 * 调用方必须在此之前执行 root.updateMatrixWorld(true)，并确保当前是 T-pose。
 */
export class BoneSnapshot {
  private readonly states = new Map<string, BoneState>();
  private readonly missingNames: string[] = [];

  constructor(root: THREE.Object3D, boneNames: readonly string[]) {
    const wanted = new Set(boneNames);

    root.traverse((obj) => {
      const bone = obj as THREE.Bone;
      if (!bone.isBone || !wanted.has(bone.name)) return;

      this.states.set(bone.name, {
        bone,
        initialLocal: bone.quaternion.clone(),
        initialWorld: bone.getWorldQuaternion(new THREE.Quaternion()),
        currentDelta: new THREE.Quaternion(),
      });
    });

    for (const name of boneNames) {
      if (!this.states.has(name)) this.missingNames.push(name);
    }
  }

  missing(): readonly string[] {
    return this.missingNames;
  }

  has(name: string): boolean {
    return this.states.has(name);
  }

  bone(name: string): THREE.Bone | undefined {
    return this.states.get(name)?.bone;
  }

  state(name: string): BoneState | undefined {
    return this.states.get(name);
  }

  worldDir(parentName: string, childName: string): THREE.Vector3 {
    const parent = this.states.get(parentName)?.bone;
    const child = this.states.get(childName)?.bone;
    if (!parent || !child) return new THREE.Vector3(0, 1, 0);
    return getWorldDir(parent, child);
  }
}