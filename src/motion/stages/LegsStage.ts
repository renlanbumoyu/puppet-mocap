import * as THREE from 'three';
import {
  BoneSnapshot,
  IDENTITY_QUAT,
  PoseFrame,
  alignTwoVectors,
  axisToVec3,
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

const BONE_NAMES = ['thighL', 'shinL', 'thighR', 'shinR'] as const;

type Side = 'L' | 'R';

export class LegsStage implements Stage {
  private readonly snapshot: BoneSnapshot;
  private readonly poseFrame = new PoseFrame();
  private readonly vec = new VecPool(16);
  private readonly qua = new QuatPool(12);
  private readonly initialDirs = new Map<Side, THREE.Vector3>();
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
    private readonly smoothness = 0.85,
    private readonly debug = false,
    bakedAxes?: BakedAxes['legAxes'],
  ) {
    rig.updateMatrixWorld(true);
    this.snapshot = new BoneSnapshot(rig, BONE_NAMES);

    for (const side of ['L', 'R'] as const) {
      const thigh = this.snapshot.bone(`thigh${side}`);
      const shin = this.snapshot.bone(`shin${side}`);
      if (!thigh || !shin) continue;

      const thighDir = new THREE.Vector3(0, -1, 0);
      this.initialDirs.set(side, thighDir);

      const worldHingeAxis = new THREE.Vector3(1, 0, 0);
      const thighWorldQ = thigh.getWorldQuaternion(new THREE.Quaternion());
      const rawLocal = worldHingeAxis
        .applyQuaternion(thighWorldQ.clone().invert())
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
        console.log(`📦 thigh${side} rawLocal(大腿局部):`, rawLocal.toArray());
      }
    }

    this.ready =
      this.initialDirs.size === 2 && this.rawAxes.size === 2;
    if (this.ready && this.debug) console.log('✅ LegsStage 初始化完成');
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
        if (this.debug) console.log('🎯 LegsStage 预热完成');
      }
      return;
    }

    this.vec.reset();
    this.qua.reset();
    if (!this.poseFrame.update(pose)) return;

    const presence = (index: number) => this.poseFrame.presence(index);

    const processLeg = (
      side: Side,
      hipIndex: number,
      kneeIndex: number,
      ankleIndex: number,
    ) => {
      const hip = this.poseFrame.point(hipIndex);
      const knee = this.poseFrame.point(kneeIndex);
      const ankle = this.poseFrame.point(ankleIndex);
      if (!hip || !knee || !ankle) return;
      if (
        presence(hipIndex) < 0.5 ||
        presence(kneeIndex) < 0.5 ||
        presence(ankleIndex) < 0.5
      ) {
        return;
      }

      const thighState = this.snapshot.state(`thigh${side}`);
      const shinState = this.snapshot.state(`shin${side}`);
      const fromA = this.initialDirs.get(side);
      if (!thighState || !shinState || !fromA) return;

      const thighBone = thighState.bone;
      const shinBone = shinState.bone;

      const curThighDir = safeNormalize(this.vec.v().copy(knee).sub(hip));
      const curShinDir = safeNormalize(this.vec.v().copy(ankle).sub(knee));
      const straightDot = Math.max(
        -1,
        Math.min(1, curShinDir.dot(curThighDir)),
      );

      const curKneeAxis = this.vec.v().crossVectors(curThighDir, curShinDir);
      const bendLength = curKneeAxis.length();

      const rawLocal = this.rawAxes.get(side);
      if (!rawLocal) return;
      const lockedAxis = this.lockedAxes[side];

      const workAxis = lockedAxis ?? rawLocal;
      const hingeWorld = workAxis.clone().applyQuaternion(thighState.initialWorld);
      const fromB = hingeWorld
        .sub(fromA.clone().multiplyScalar(hingeWorld.dot(fromA)))
        .normalize();

      const blend = smoothstep(bendLength, 0.01, 0.03);
      let thighWorldDelta: THREE.Quaternion;

      if (blend > 0.999) {
        curKneeAxis.divideScalar(Math.max(bendLength, 1e-10));
        thighWorldDelta = alignTwoVectors(fromA, fromB, curThighDir, curKneeAxis);
      } else if (blend < 0.001) {
        thighWorldDelta = this.qua.q().setFromUnitVectors(fromA, curThighDir);
      } else {
        curKneeAxis.divideScalar(Math.max(bendLength, 1e-10));
        const fullDelta = alignTwoVectors(fromA, fromB, curThighDir, curKneeAxis);
        const dirOnly = this.qua.q().setFromUnitVectors(fromA, curThighDir);
        thighWorldDelta = this.qua
          .q()
          .slerpQuaternions(dirOnly, fullDelta, blend);
      }

      if (!lockedAxis && bendLength > 0.03 && straightDot < 0.994) {
        const thighWorldQ = thighBone.getWorldQuaternion(this.qua.q());
        const localThigh = this.vec
          .v()
          .copy(curThighDir)
          .applyQuaternion(thighWorldQ.clone().invert())
          .normalize();
        const localShin = this.vec
          .v()
          .copy(curShinDir)
          .applyQuaternion(thighWorldQ.clone().invert())
          .normalize();
        const bendAngle = Math.acos(straightDot);

        const qPos = this.qua.q().setFromAxisAngle(rawLocal, bendAngle);
        const predPos = this.vec.v().copy(localThigh).applyQuaternion(qPos);
        const qNeg = this.qua
          .q()
          .setFromAxisAngle(rawLocal.clone().negate(), bendAngle);
        const predNeg = this.vec.v().copy(localThigh).applyQuaternion(qNeg);

        const distPos = predPos.dot(localShin);
        const distNeg = predNeg.dot(localShin);
        const sign = distPos >= distNeg ? 1 : -1;
        const finalAxis = rawLocal.clone().multiplyScalar(sign);

        this.lockedAxes[side] = finalAxis;

        if (this.debug) {
          console.log(
            `🔒 shin${side}:`,
            finalAxis.toArray(),
            sign > 0 ? '同向' : '反向',
          );
        }
      }

      if (thighState.initialLocal) {
        const thighLocalDelta = worldTposeDeltaToLocal(
          thighBone,
          thighWorldDelta,
          thighState.initialLocal,
          thighState.initialWorld,
        );
        const sf = 1 - Math.pow(this.smoothness, dt * 60);
        thighState.currentDelta.slerp(thighLocalDelta, sf);
        if (!isQuaternionValid(thighState.currentDelta)) {
          thighState.currentDelta.set(0, 0, 0, 1);
        }
        thighBone.quaternion
          .copy(thighState.initialLocal)
          .multiply(thighState.currentDelta);
        thighBone.updateMatrixWorld(true);
      }

      const kneeAxis = this.lockedAxes[side] ?? rawLocal;
      const shinWorldDelta =
        straightDot > 0.9994
          ? IDENTITY_QUAT
          : this.qua.q().setFromAxisAngle(kneeAxis, Math.acos(straightDot));

      if (shinState.initialLocal) {
        const sf = 1 - Math.pow(this.smoothness, dt * 60);
        shinState.currentDelta.slerp(shinWorldDelta, sf);
        if (!isQuaternionValid(shinState.currentDelta)) {
          shinState.currentDelta.set(0, 0, 0, 1);
        }
        shinBone.quaternion
          .copy(shinState.initialLocal)
          .multiply(shinState.currentDelta);
        shinBone.updateMatrixWorld(true);
      }
    };

    processLeg('L', 23, 25, 27);
    processLeg('R', 24, 26, 28);
  }

  reset(): void {
    for (const side of ['L', 'R'] as const) {
      for (const name of [`thigh${side}`, `shin${side}`]) {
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