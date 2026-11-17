import * as THREE from 'three';
import type { AxisData } from '../types';

/**
 * 向量有效性检测：零向量与 NaN 都视为无效
 */
export function isVectorValid(v: THREE.Vector3) {
  if (!v) return false;
  return isFinite(v.x) && isFinite(v.y) && isFinite(v.z) && !(v.x === 0 && v.y === 0 && v.z === 0);
}

/**
 * 安全的 normalize（返回新向量，失败返回单位向上向量）
 */
export function safeNormalize(v: THREE.Vector3) {
  if (!isVectorValid(v)) return new THREE.Vector3(0, 1, 0);
  const clone = v.clone();
  const len = clone.length();
  if (len < 0.0001) return new THREE.Vector3(0, 1, 0);
  return clone.divideScalar(len);
}

/** 数组 → Vector3 */
export function axisToVec3(a: AxisData | null): THREE.Vector3 | null {
  if (!a) return null;
  return new THREE.Vector3(a[0], a[1], a[2]);
}

/**
 * 世界坐标系下父骨骼指向子骨骼的方向
 * 注意：这是两个骨骼原点的差，不保证等于某根骨骼自身的朝向。
 */
export const getWorldDir = (parent: THREE.Bone, child: THREE.Bone) => {
  const p = new THREE.Vector3();
  const c = new THREE.Vector3();
  parent.getWorldPosition(p);
  child.getWorldPosition(c);
  return safeNormalize(c.clone().sub(p));
};

/**
 * 将任意方向吸附到最近的主轴（±X, ±Y, ±Z）
 * 标准绑定模型推荐开启，非标准绑定建议关闭直接使用原始轴
 */
export function snapToCardinal(v: THREE.Vector3): THREE.Vector3 {
  const ax = Math.abs(v.x), ay = Math.abs(v.y), az = Math.abs(v.z);
  if (ax >= ay && ax >= az) return new THREE.Vector3(v.x > 0 ? 1 : -1, 0, 0);
  if (ay >= ax && ay >= az) return new THREE.Vector3(0, v.y > 0 ? 1 : -1, 0);
  return new THREE.Vector3(0, 0, v.z > 0 ? 1 : -1);
}