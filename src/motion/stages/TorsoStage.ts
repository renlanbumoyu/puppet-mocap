import * as THREE from 'three';
import {
  BoneSnapshot,
  IDENTITY_QUAT,
  PoseFrame,
  alignTwoVectors,
  getWorldDir,
  isQuaternionValid,
  safeNormalize,
  smootherstep,
  worldTposeDeltaToLocal,
} from '../../ik';
import { QuatPool, VecPool } from '../scratch';
import type { MocapFrame } from '../types';
import type { Stage } from './Stage';

const WARMUP_LIMIT = 30;
const SPINE_SEGMENTS = 3;
const DEAD_ZONE = 0.0087;

const BONE_NAMES = [
  'hips',
  ...Array.from({ length: SPINE_SEGMENTS }, (_, i) => `spine${i + 1}`),
  'neck',
  'head',
  'clavicleL',
  'clavicleR',
] as const;

export class TorsoStage implements Stage {
  private readonly snapshot: BoneSnapshot;
  private readonly poseFrame = new PoseFrame();
  private readonly vec = new VecPool(16);
  private readonly qua = new QuatPool(12);
  private readonly targets = new Map<string, THREE.Quaternion>();

  private readonly spineDir = new THREE.Vector3();
  private readonly refSpineDir = new THREE.Vector3();
  private readonly refShoulderLine = new THREE.Vector3();
  private readonly faceDir = new THREE.Vector3(0, 0, 1);
  private readonly headLine = new THREE.Vector3();
  private readonly neckDir = new THREE.Vector3();
  private readonly neckLine = new THREE.Vector3();

  private readonly ready: boolean;
  private warmupFrames = 0;
  private warmedUp = false;

  constructor(
    rig: THREE.Object3D,
    private readonly smoothness = 0.95,
    private readonly debug = false,
  ) {
    rig.updateMatrixWorld(true);
    this.snapshot = new BoneSnapshot(rig, BONE_NAMES);

    const hips = this.snapshot.bone('hips');
    const neck = this.snapshot.bone('neck');
    const clavicleL = this.snapshot.bone('clavicleL');
    const clavicleR = this.snapshot.bone('clavicleR');
    this.ready = Boolean(hips && neck && clavicleL && clavicleR);
    if (!this.ready) return;

    const spineDir = getWorldDir(hips!, neck!);
    this.refSpineDir.copy(spineDir);

    const clavicleLPosition = clavicleL!.getWorldPosition(new THREE.Vector3());
    const clavicleRPosition = clavicleR!.getWorldPosition(new THREE.Vector3());
    const shoulderLine = safeNormalize(clavicleRPosition.clone().sub(clavicleLPosition));
    shoulderLine
      .sub(spineDir.clone().multiplyScalar(shoulderLine.dot(spineDir)))
      .normalize();
    this.refShoulderLine.copy(shoulderLine);

    this.headLine.copy(shoulderLine).sub(
      this.faceDir.clone().multiplyScalar(this.faceDir.dot(shoulderLine)),
    );
    this.headLine.normalize();

    const neckPosition = neck!.getWorldPosition(new THREE.Vector3());
    const clavicleCenter = clavicleLPosition.add(clavicleRPosition).multiplyScalar(0.5);
    this.neckDir.copy(neckPosition).sub(clavicleCenter);
    this.neckLine.copy(shoulderLine).sub(
      this.neckDir.clone().multiplyScalar(this.neckDir.dot(shoulderLine)),
    );
    this.neckLine.normalize();

    this.spineDir.copy(this.refSpineDir);

    if (this.debug) {
      console.log('✅ TorsoStage 初始化完成', {
        spineDir: this.refSpineDir.toArray(),
        shoulderLine: this.refShoulderLine.toArray(),
      });
    }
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
        if (this.debug) console.log('🎯 TorsoStage 预热完成');
      }
      return;
    }

    this.vec.reset();
    this.qua.reset();
    if (!this.poseFrame.update(pose)) return;

    const presence = (index: number) => this.poseFrame.presence(index);
    const shoulderLeft = this.poseFrame.point(11);
    const shoulderRight = this.poseFrame.point(12);
    const hipLeft = this.poseFrame.point(23);
    const hipRight = this.poseFrame.point(24);
    const nose = this.poseFrame.point(0);
    const leftEar = this.poseFrame.point(7);
    const rightEar = this.poseFrame.point(8);

    this.targets.clear();

    if (
      shoulderLeft &&
      shoulderRight &&
      presence(11) > 0.5 &&
      presence(12) > 0.5
    ) {
      const hipsOK =
        hipLeft && hipRight && presence(23) > 0.5 && presence(24) > 0.5;

      const hipCenter = hipsOK
        ? this.vec.v().copy(hipLeft!).add(hipRight!).multiplyScalar(0.5)
        : null;
      const shoulderCenter = this.vec
        .v()
        .copy(shoulderLeft)
        .add(shoulderRight)
        .multiplyScalar(0.5);

      const curSpineDir = hipCenter
        ? safeNormalize(this.vec.v().copy(shoulderCenter).sub(hipCenter))
        : this.spineDir;
      if (hipCenter) this.spineDir.copy(curSpineDir);

      const curShoulderLine = safeNormalize(
        this.vec.v().copy(shoulderRight).sub(shoulderLeft),
      );
      curShoulderLine
        .sub(
          this.vec
            .v()
            .copy(curSpineDir)
            .multiplyScalar(curShoulderLine.dot(curSpineDir)),
        )
        .normalize();

      const shoulderConf = (presence(11) + presence(12)) / 2;
      const blendFactor = smootherstep(shoulderConf, 0.5, 0.8);

      const baseSpineDir = this.vec.v().copy(this.refSpineDir);
      let torsoWorldDelta: THREE.Quaternion;

      if (blendFactor > 0.999) {
        const baseShoulderLine = this.vec.v().copy(this.refShoulderLine);
        torsoWorldDelta = alignTwoVectors(
          baseSpineDir,
          baseShoulderLine,
          curSpineDir,
          curShoulderLine,
        );
      } else if (blendFactor < 0.001) {
        torsoWorldDelta = this.qua.q().setFromUnitVectors(baseSpineDir, curSpineDir);
      } else {
        const baseShoulderLine = this.vec.v().copy(this.refShoulderLine);
        const fullData = alignTwoVectors(
          baseSpineDir,
          baseShoulderLine,
          curSpineDir,
          curShoulderLine,
        );
        const dirOnlyDelta = this.qua.q().setFromUnitVectors(baseSpineDir, curSpineDir);
        torsoWorldDelta = this.qua
          .q()
          .slerpQuaternions(dirOnlyDelta, fullData, blendFactor);
      }

      if (this.debug) {
        const angle = THREE.MathUtils.radToDeg(torsoWorldDelta.angleTo(IDENTITY_QUAT));
        console.log('躯干总旋转角度(度)', angle);
      }

      if (isQuaternionValid(torsoWorldDelta)) {
        const topSpineState = this.snapshot.state(`spine${SPINE_SEGMENTS}`);
        if (!topSpineState) return;

        const topLocalDelta = worldTposeDeltaToLocal(
          topSpineState.bone,
          torsoWorldDelta,
          topSpineState.initialLocal,
          topSpineState.initialWorld,
        );

        for (let i = 1; i <= SPINE_SEGMENTS; i++) {
          const weight = i / SPINE_SEGMENTS;
          const segDelta = this.qua
            .q()
            .slerpQuaternions(IDENTITY_QUAT, topLocalDelta, weight);
          if (isQuaternionValid(segDelta)) {
            this.targets.set(`spine${i}`, segDelta);
          }
        }
      }
    }

    if (
      nose &&
      leftEar &&
      rightEar &&
      presence(0) > 0.5 &&
      presence(7) > 0.5 &&
      presence(8) > 0.5
    ) {
      const earCenter = this.vec.v().addVectors(leftEar, rightEar).multiplyScalar(0.5);
      const curFaceDir = safeNormalize(this.vec.v().copy(nose).sub(earCenter));
      const curHeadLine = safeNormalize(this.vec.v().copy(rightEar).sub(leftEar));
      curFaceDir
        .sub(
          this.vec
            .v()
            .copy(curHeadLine)
            .multiplyScalar(curFaceDir.dot(curHeadLine)),
        )
        .normalize();

      const worldDelta = alignTwoVectors(
        this.faceDir,
        this.headLine,
        curFaceDir,
        curHeadLine,
      );
      const headState = this.snapshot.state('head');
      if (isQuaternionValid(worldDelta) && headState) {
        this.targets.set(
          'head',
          worldTposeDeltaToLocal(
            headState.bone,
            worldDelta,
            headState.initialLocal,
            headState.initialWorld,
          ),
        );
      }
    }

    if (
      nose &&
      shoulderLeft &&
      shoulderRight &&
      presence(0) > 0.5 &&
      presence(11) > 0.5 &&
      presence(12) > 0.5
    ) {
      const shoulderCenter = this.vec
        .v()
        .copy(shoulderLeft)
        .add(shoulderRight)
        .multiplyScalar(0.5);
      const curNeckDir = safeNormalize(nose.clone().sub(shoulderCenter));
      const curNeckLine = safeNormalize(
        this.vec.v().copy(shoulderRight).sub(shoulderLeft),
      );
      curNeckLine
        .sub(
          this.vec
            .v()
            .copy(curNeckDir)
            .multiplyScalar(curNeckLine.dot(curNeckDir)),
        )
        .normalize();

      const worldDelta = alignTwoVectors(
        this.neckDir,
        this.neckLine,
        curNeckDir,
        curNeckLine,
      );
      const neckState = this.snapshot.state('neck');
      if (isQuaternionValid(worldDelta) && neckState) {
        this.targets.set(
          'neck',
          worldTposeDeltaToLocal(
            neckState.bone,
            worldDelta,
            neckState.initialLocal,
            neckState.initialWorld,
          ),
        );
      }
    }

    const applyOrder = [
      ...Array.from({ length: SPINE_SEGMENTS }, (_, i) => `spine${i + 1}`),
      'neck',
      'head',
    ];
    const sf = 1 - Math.pow(this.smoothness, dt * 60);

    for (const boneName of applyOrder) {
      const state = this.snapshot.state(boneName);
      const localDelta = this.targets.get(boneName);
      if (!state || !localDelta) continue;

      if (localDelta.angleTo(IDENTITY_QUAT) < DEAD_ZONE) continue;

      state.currentDelta.slerp(localDelta, sf);
      if (!isQuaternionValid(state.currentDelta)) {
        state.currentDelta.set(0, 0, 0, 1);
      }

      state.bone.quaternion.copy(state.initialLocal).multiply(state.currentDelta);
      state.bone.updateWorldMatrix(true, false);
    }
  }

  reset(): void {
    for (const state of this.snapshotStates()) {
      state.bone.quaternion.copy(state.initialLocal);
      state.currentDelta.identity();
    }
    this.spineDir.copy(this.refSpineDir);
    this.targets.clear();
  }

  private snapshotStates() {
    const states = [];
    for (const name of BONE_NAMES) {
      const state = this.snapshot.state(name);
      if (state) states.push(state);
    }
    return states;
  }
}