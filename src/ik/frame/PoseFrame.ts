import * as THREE from 'three';
import type { LandmarkLike } from '../types';

/** MediaPipe Pose 的常用关键点索引 */
export const POSE_INDEX = {
  NOSE: 0,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
} as const;

const POSE_POINT_COUNT = 33;
const HAND_POINT_COUNT = 21;

/**
 * Pose 关键点帧。
 *
 * - 33 个 Vector3 预分配并原地覆写；
 * - valid 与 visibility 分离：零向量仍然 valid，visibility 独立读取；
 * - point() 对无效坐标返回 null，与 convertLandmark 的语义一致。
 */
export class PoseFrame {
  private readonly points: THREE.Vector3[] = Array.from(
    { length: POSE_POINT_COUNT },
    () => new THREE.Vector3(),
  );
  private readonly validFlags = new Array<boolean>(POSE_POINT_COUNT).fill(false);
  private readonly visibilities = new Array<number>(POSE_POINT_COUNT).fill(0);

  update(landmarks: LandmarkLike[] | null): boolean {
    if (!landmarks || landmarks.length < POSE_POINT_COUNT) return false;

    for (let i = 0; i < POSE_POINT_COUNT; i++) {
      const lm = landmarks[i] as LandmarkLike | undefined;
      this.visibilities[i] = lm?.visibility ?? 0;

      if (!lm || lm.x === null || lm.y === null || lm.z === null || isNaN(lm.x)) {
        this.validFlags[i] = false;
        continue;
      }

      this.points[i].set(lm.x, -lm.y, -lm.z);
      this.validFlags[i] = true;
    }

    return true;
  }

  point(i: number): THREE.Vector3 | null {
    return this.validFlags[i] ? this.points[i] : null;
  }

  valid(i: number): boolean {
    return this.validFlags[i] ?? false;
  }

  presence(i: number): number {
    return this.visibilities[i] ?? 0;
  }

  has(i: number, min = 0.5): boolean {
    return this.valid(i) && this.presence(i) >= min;
  }
}

/**
 * 手部关键点帧。
 *
 * 手部数据没有 visibility，也没有逐点有效性过滤；这里只做
 * (x, -y, -z) 拷贝，保持与 Hands7 现有逻辑一致。
 * points 为预分配数组，update() 原地覆写。
 */
export class HandFrame {
  readonly points: THREE.Vector3[] = Array.from(
    { length: HAND_POINT_COUNT },
    () => new THREE.Vector3(),
  );

  update(landmarks: LandmarkLike[] | null): boolean {
    if (!landmarks || landmarks.length < HAND_POINT_COUNT) return false;

    for (let i = 0; i < HAND_POINT_COUNT; i++) {
      const lm = landmarks[i] as LandmarkLike | undefined;
      if (!lm) continue;
      this.points[i].set(lm.x, -lm.y, -lm.z);
    }

    return true;
  }

  point(i: number): THREE.Vector3 {
    return this.points[i];
  }
}