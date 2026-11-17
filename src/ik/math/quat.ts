import * as THREE from 'three';

/**
 * 冻结的单位四元数。
 * 旧代码把 useQuatStack().q() 的返回值当单位四元数用，但 reset()
 * 只回退指针，不清空池对象，跨帧会残留历史旋转。所有“单位元”语义
 * 必须引用这个常量，而不是从池里取一个值。
 */
export const IDENTITY_QUAT = Object.freeze(new THREE.Quaternion(0, 0, 0, 1));

/**
 * 四元数有效性检测
 */
export function isQuaternionValid(q: THREE.Quaternion) {
  if (!q) return false;
  return isFinite(q.x) && isFinite(q.y) && isFinite(q.z) && isFinite(q.w);
}

/**
 * 【姿态差值型增量 通解版】
 * 通用所有模型，不依赖 T-pose 父链是否为单位元
 */
export function worldTposeDeltaToLocal(
  bone: THREE.Bone,
  worldTotalDelta: THREE.Quaternion,
  initLocalQuat: THREE.Quaternion,
  initWorldQuat: THREE.Quaternion,
) {
  const parentWorldQuat = new THREE.Quaternion();
  if (bone.parent) bone.parent.getWorldQuaternion(parentWorldQuat);

  const invP = parentWorldQuat.clone().invert();
  const invI0 = initLocalQuat.clone().invert();

  // 真正的通解公式：inv(I0) * inv(P) * D * W0
  return invI0.multiply(invP).multiply(worldTotalDelta).multiply(initWorldQuat);
}

// 双向量对齐：唯一确定旋转，无扭转歧义
// 双向量约束，fromB/toB 是相对于其他向量的，不能约束向量自身的自旋。
export function alignTwoVectors(
  fromA: THREE.Vector3,
  fromB: THREE.Vector3,
  toA: THREE.Vector3,
  toB: THREE.Vector3,
) {
  const q1 = new THREE.Quaternion().setFromUnitVectors(fromA, toA);
  const rotatedB = fromB.clone().applyQuaternion(q1);
  const sin = rotatedB.clone().cross(toB).dot(toA);
  const cos = rotatedB.dot(toB);
  const angle = Math.atan2(sin, cos);
  const q2 = new THREE.Quaternion().setFromAxisAngle(toA, angle);
  return q2.multiply(q1);
}