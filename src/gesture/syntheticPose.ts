import * as THREE from 'three';
import { POSE_INDEX, type LandmarkLike } from '../ik';
import {
  buildGestureTargets,
  DEFAULT_GESTURE_TUNING,
  type GestureTuning,
} from './GestureTuning';
import type { MoveGesture } from './GestureRecognizer';

export type SyntheticPoseName = MoveGesture | 'neutral';

export const SYNTHETIC_ASPECT = 1;

const UPPER_ARM = 0.16;
const FOREARM = 0.16;
const SHOULDER_HALF = 0.2;
const SHOULDER_Y = -0.2;
const VISIBILITY = 0.99;

export function createSyntheticPose(
  name: SyntheticPoseName,
  tuning: GestureTuning = DEFAULT_GESTURE_TUNING,
): LandmarkLike[] {
  const landmarks: LandmarkLike[] = Array.from(
    { length: 33 },
    () => ({ x: 0, y: 0, z: 0, visibility: 0.5 }),
  );
  const set = (
    index: number,
    position: THREE.Vector3,
  ): void => {
    landmarks[index] = {
      x: position.x,
      y: -position.y,
      z: -position.z,
      visibility: VISIBILITY,
    };
  };

  const targets = buildGestureTargets(tuning);
  const shoulderL = new THREE.Vector3(-SHOULDER_HALF, SHOULDER_Y, 0);
  const shoulderR = new THREE.Vector3(SHOULDER_HALF, SHOULDER_Y, 0);

  const chain = (
    shoulderIndex: number,
    elbowIndex: number,
    wristIndex: number,
    shoulder: THREE.Vector3,
    upperDir: THREE.Vector3,
    foreDir: THREE.Vector3,
  ): void => {
    const elbow = shoulder.clone().addScaledVector(upperDir, UPPER_ARM);
    const wrist = elbow.clone().addScaledVector(foreDir, FOREARM);
    set(shoulderIndex, shoulder);
    set(elbowIndex, elbow);
    set(wristIndex, wrist);
  };

  const downUpper = new THREE.Vector3(0, 0, 1);
  const downFore = new THREE.Vector3(0, targets.downYZ.x, targets.downYZ.y).normalize();
  const upDir = new THREE.Vector3(0, targets.upYZ.x, targets.upYZ.y).normalize();
  const restL = new THREE.Vector3(-0.2, -0.98, 0).normalize();
  const restR = new THREE.Vector3(0.2, -0.98, 0).normalize();

  if (name === 'neutral') {
    chain(
      POSE_INDEX.LEFT_SHOULDER,
      POSE_INDEX.LEFT_ELBOW,
      POSE_INDEX.LEFT_WRIST,
      shoulderL,
      restL,
      restL,
    );
    chain(
      POSE_INDEX.RIGHT_SHOULDER,
      POSE_INDEX.RIGHT_ELBOW,
      POSE_INDEX.RIGHT_WRIST,
      shoulderR,
      restR,
      restR,
    );
    return landmarks;
  }

  if (name === 'left') {
    chain(
      POSE_INDEX.LEFT_SHOULDER,
      POSE_INDEX.LEFT_ELBOW,
      POSE_INDEX.LEFT_WRIST,
      shoulderL,
      targets.pointL,
      targets.pointL,
    );
    chain(
      POSE_INDEX.RIGHT_SHOULDER,
      POSE_INDEX.RIGHT_ELBOW,
      POSE_INDEX.RIGHT_WRIST,
      shoulderR,
      targets.supportUpper,
      targets.supportFore,
    );
    return landmarks;
  }

  if (name === 'right') {
    chain(
      POSE_INDEX.LEFT_SHOULDER,
      POSE_INDEX.LEFT_ELBOW,
      POSE_INDEX.LEFT_WRIST,
      shoulderL,
      targets.supportUpper,
      targets.supportFore,
    );
    chain(
      POSE_INDEX.RIGHT_SHOULDER,
      POSE_INDEX.RIGHT_ELBOW,
      POSE_INDEX.RIGHT_WRIST,
      shoulderR,
      targets.pointR,
      targets.pointR,
    );
    return landmarks;
  }

  if (name === 'up') {
    chain(
      POSE_INDEX.LEFT_SHOULDER,
      POSE_INDEX.LEFT_ELBOW,
      POSE_INDEX.LEFT_WRIST,
      shoulderL,
      upDir,
      upDir,
    );
    chain(
      POSE_INDEX.RIGHT_SHOULDER,
      POSE_INDEX.RIGHT_ELBOW,
      POSE_INDEX.RIGHT_WRIST,
      shoulderR,
      upDir,
      upDir,
    );
    return landmarks;
  }

  chain(
    POSE_INDEX.LEFT_SHOULDER,
    POSE_INDEX.LEFT_ELBOW,
    POSE_INDEX.LEFT_WRIST,
    shoulderL,
    downUpper,
    downFore,
  );
  chain(
    POSE_INDEX.RIGHT_SHOULDER,
    POSE_INDEX.RIGHT_ELBOW,
    POSE_INDEX.RIGHT_WRIST,
    shoulderR,
    downUpper,
    downFore,
  );
  return landmarks;
}
