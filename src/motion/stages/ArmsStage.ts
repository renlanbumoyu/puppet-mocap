import * as THREE from 'three';
import {
  BoneSnapshot,
  IDENTITY_QUAT,
  PoseFrame,
  alignTwoVectors,
  axisToVec3,
  getWorldDir,
  isQuaternionValid,
  safeNormalize,
  smoothstep,
  worldTposeDeltaToLocal,
} from '../../ik';
import type { BakedAxes } from '../types';
import { QuatPool, VecPool } from '../scratch';
import type { MocapFrame } from '../types';
import type { Stage } from './Stage';

const WARMUP_LIMIT = 30;

const BONE_NAMES = ['upper_armL', 'forearmL', 'upper_armR', 'forearmR'] as const;

type Side = 'L' | 'R';

export class ArmsStage implements Stage {
  private readonly snapshot: BoneSnapshot;
  private readonly poseFrame = new PoseFrame();
  private readonly vec = new VecPool(16);
  private readonly qua = new QuatPool(12);
  private readonly initialDirs = new Map<string, THREE.Vector3>();
  private readonly rawAxes = new Map<Side, THREE.Vector3>();
  private readonly bakedAxes = new Map<Side, THREE.Vector3>();

  readonly lockedAxes: { L: THREE.Vector3 | null; R: THREE.Vector3 | null } = {
    L: null,
    R: null,
  };

  private readonly ready: boolean;
  private warmupFrames = 0;
  private warmedUp = false;

  constructor(
    rig: THREE.Object3D,
    private readonly smoothness = 0.9,
    private readonly debug = false,
    bakedAxes?: BakedAxes['armAxes'],
  ) {
    rig.updateMatrixWorld(true);
    this.snapshot = new BoneSnapshot(rig, BONE_NAMES);

    const sides: Side[] = ['L', 'R'];
    for (const side of sides) {
      const upperArm = this.snapshot.bone(`upper_arm${side}`);
      const forearm = this.snapshot.bone(`forearm${side}`);
      if (!upperArm || !forearm || !upperArm.parent) continue;

      const upperDir = getWorldDir(upperArm.parent as THREE.Bone, upperArm);
      if (upperDir.lengthSq() < 1e-8) continue;
      this.initialDirs.set(`upper_arm${side}`, upperDir);

      const worldHingeAxis = new THREE.Vector3(0, 1, 0);
      worldHingeAxis
        .sub(upperDir.clone().multiplyScalar(worldHingeAxis.dot(upperDir)))
        .normalize();
      if (worldHingeAxis.lengthSq() < 1e-8) continue;

      const upperWorldQ = upperArm.getWorldQuaternion(new THREE.Quaternion());
      const rawLocal = worldHingeAxis
        .applyQuaternion(upperWorldQ.clone().invert())
        .normalize();
      this.rawAxes.set(side, rawLocal);

      const baked = bakedAxes?.[side];
      if (baked) {
        const locked = axisToVec3(baked);
        if (locked) {
          this.bakedAxes.set(side, locked);
          this.lockedAxes[side] = locked.clone();
        }
      }

      if (this.debug) {
        console.log(`📦 upper_arm${side} rawLocal(大臂局部):`, rawLocal.toArray());
      }
    }

    this.ready =
      this.initialDirs.size === 2 && this.rawAxes.size === 2;
    if (this.ready && this.debug) console.log('✅ ArmsStage 初始化完成');
  }

  get missing(): readonly string[] {
    return this.snapshot.missing();
  }

  update(dt: number, frame: MocapFrame): void {
    if (!this.ready) return;
    const pose = frame.pose;
    if (!pose || pose.length < 33) return;

    if (!this.warmedUp) {
      this.warmupFrames++;
      if (this.warmupFrames >= WARMUP_LIMIT) {
        this.warmedUp = true;
        if (this.debug) console.log('🎯 ArmsStage 预热完成');
      }
      return;
    }

    this.vec.reset();
    this.qua.reset();
    if (!this.poseFrame.update(pose)) return;

    const presence = (index: number) => this.poseFrame.presence(index);

    const processArm = (
      side: Side,
      shoulderIndex: number,
      elbowIndex: number,
      wristIndex: number,
    ) => {
      const shoulder = this.poseFrame.point(shoulderIndex);
      const elbow = this.poseFrame.point(elbowIndex);
      const wrist = this.poseFrame.point(wristIndex);
      if (!shoulder || !elbow || !wrist) return;
      if (
        presence(shoulderIndex) < 0.5 ||
        presence(elbowIndex) < 0.5 ||
        presence(wristIndex) < 0.5
      ) {
        return;
      }

      const upperState = this.snapshot.state(`upper_arm${side}`);
      const foreState = this.snapshot.state(`forearm${side}`);
      const fromA = this.initialDirs.get(`upper_arm${side}`);
      if (!upperState || !foreState || !fromA) return;

      const upperBone = upperState.bone;
      const forearmBone = foreState.bone;

      const curUpperDir = safeNormalize(this.vec.v().copy(elbow).sub(shoulder));
      const curForearmDir = safeNormalize(this.vec.v().copy(wrist).sub(elbow));
      const straightDot = Math.max(-1, Math.min(1, curUpperDir.dot(curForearmDir)));

      const curElbowAxis = this.vec.v().crossVectors(curUpperDir, curForearmDir);
      const bendLength = curElbowAxis.length();

      const rawLocal = this.rawAxes.get(side);
      if (!rawLocal) return;
      const lockedAxis = this.lockedAxes[side];

      const workAxis = lockedAxis ?? rawLocal;
      const hingeWorld = workAxis.clone().applyQuaternion(upperState.initialWorld);
      const fromB = hingeWorld
        .sub(fromA.clone().multiplyScalar(hingeWorld.dot(fromA)))
        .normalize();

      const blend = smoothstep(bendLength, 0.01, 0.03);
      let upperWorldDelta: THREE.Quaternion;

      if (blend > 0.999) {
        curElbowAxis.divideScalar(Math.max(bendLength, 1e-10));
        upperWorldDelta = alignTwoVectors(fromA, fromB, curUpperDir, curElbowAxis);
      } else if (blend < 0.001) {
        upperWorldDelta = this.qua.q().setFromUnitVectors(fromA, curUpperDir);
      } else {
        curElbowAxis.divideScalar(Math.max(bendLength, 1e-10));
        const fullDelta = alignTwoVectors(fromA, fromB, curUpperDir, curElbowAxis);
        const dirOnly = this.qua.q().setFromUnitVectors(fromA, curUpperDir);
        upperWorldDelta = this.qua
          .q()
          .slerpQuaternions(dirOnly, fullDelta, blend);
      }

      if (!lockedAxis && bendLength > 0.03 && straightDot < 0.9994) {
        const upperWorldQ = upperBone.getWorldQuaternion(this.qua.q());
        const localUpper = this.vec
          .v()
          .copy(curUpperDir)
          .applyQuaternion(upperWorldQ.clone().invert())
          .normalize();
        const localForearm = this.vec
          .v()
          .copy(curForearmDir)
          .applyQuaternion(upperWorldQ.clone().invert())
          .normalize();
        const bendAngle = Math.acos(straightDot);

        const qPos = this.qua.q().setFromAxisAngle(rawLocal, bendAngle);
        const predPos = this.vec.v().copy(localUpper).applyQuaternion(qPos);
        const qNeg = this.qua
          .q()
          .setFromAxisAngle(rawLocal.clone().negate(), bendAngle);
        const predNeg = this.vec.v().copy(localUpper).applyQuaternion(qNeg);

        const distPos = predPos.dot(localForearm);
        const distNeg = predNeg.dot(localForearm);
        const sign = distPos >= distNeg ? 1 : -1;
        const finalAxis = rawLocal.clone().multiplyScalar(sign);

        this.lockedAxes[side] = finalAxis;

        if (this.debug) {
          console.log(
            `🔒 forearm${side}:`,
            finalAxis.toArray(),
            sign > 0 ? '同向' : '反向',
          );
        }
      }

      if (upperState.initialLocal && upperState.initialWorld) {
        const upperLocalDelta = worldTposeDeltaToLocal(
          upperBone,
          upperWorldDelta,
          upperState.initialLocal,
          upperState.initialWorld,
        );
        const sf = 1 - Math.pow(this.smoothness, dt * 60);
        upperState.currentDelta.slerp(upperLocalDelta, sf);
        if (!isQuaternionValid(upperState.currentDelta)) {
          upperState.currentDelta.set(0, 0, 0, 1);
        }
        upperBone.quaternion
          .copy(upperState.initialLocal)
          .multiply(upperState.currentDelta);
        upperBone.updateMatrixWorld(true);
      }

      const forearmAxis = this.lockedAxes[side] ?? rawLocal;
      const forearmWorldDelta =
        straightDot > 0.9994
          ? IDENTITY_QUAT
          : this.qua.q().setFromAxisAngle(forearmAxis, Math.acos(straightDot));

      if (foreState.initialLocal) {
        const sf = 1 - Math.pow(this.smoothness, dt * 60);
        foreState.currentDelta.slerp(forearmWorldDelta, sf);
        if (!isQuaternionValid(foreState.currentDelta)) {
          foreState.currentDelta.set(0, 0, 0, 1);
        }
        forearmBone.quaternion
          .copy(foreState.initialLocal)
          .multiply(foreState.currentDelta);
        forearmBone.updateMatrixWorld(true);
      }
    };

    processArm('L', 11, 13, 15);
    processArm('R', 12, 14, 16);
  }

  reset(): void {
    for (const side of ['L', 'R'] as const) {
      for (const name of [`upper_arm${side}`, `forearm${side}`]) {
        const state = this.snapshot.state(name);
        if (!state) continue;
        state.bone.quaternion.copy(state.initialLocal);
        state.currentDelta.identity();
      }
      const baked = this.bakedAxes.get(side);
      this.lockedAxes[side] = baked ? baked.clone() : null;
    }
  }
}