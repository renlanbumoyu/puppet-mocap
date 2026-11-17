import * as THREE from 'three';
import type { LandmarkLike } from '../types';

/**
 * MediaPipe 世界坐标转换为 Three.js 世界坐标
 * 固定变换：X 不变，Y 取反，Z 取反
 */
export function convertLandmark(lm: LandmarkLike) {
  if (!lm || lm.x === null || lm.y === null || lm.z === null || isNaN(lm.x)) {
    return null; // 不可用
  }
  return new THREE.Vector3(lm.x, -lm.y, -lm.z);
}