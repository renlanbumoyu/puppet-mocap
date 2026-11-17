import * as THREE from 'three';
import { REQUIRED_BONES } from './rigContract';
import { ArmsStage } from './stages/ArmsStage';
import { HandsStage } from './stages/HandsStage';
import { LegsStage } from './stages/LegsStage';
import { TorsoStage } from './stages/TorsoStage';
import type { MocapFrame, MotionConfig } from './types';

const DEFAULT_SMOOTHNESS = {
  torso: 0.95,
  arms: 0.9,
  hands: 0.9,
  legs: 0.85,
};

export class MotionDriver {
  readonly rig: THREE.Object3D;
  readonly torso: TorsoStage;
  readonly arms: ArmsStage;
  readonly hands: HandsStage | null;
  readonly legs: LegsStage | null;
  readonly missingBones: readonly string[];

  private enabled = true;

  constructor(rig: THREE.Object3D, config: MotionConfig = {}) {
    const { hands = false, legs = false, axes, debug = false } = config;

    rig.updateMatrixWorld(true);
    this.rig = rig;

    const smoothness = config.smoothness;
    const torsoSmooth = smoothness ?? DEFAULT_SMOOTHNESS.torso;
    const armSmooth = smoothness ?? DEFAULT_SMOOTHNESS.arms;
    const handSmooth = smoothness ?? DEFAULT_SMOOTHNESS.hands;
    const legSmooth = smoothness ?? DEFAULT_SMOOTHNESS.legs;

    this.torso = new TorsoStage(rig, torsoSmooth, debug);
    this.arms = new ArmsStage(rig, armSmooth, debug, axes?.armAxes);
    this.hands = hands
      ? new HandsStage(rig, handSmooth, debug, axes?.handAxes)
      : null;
    this.legs = legs
      ? new LegsStage(rig, legSmooth, debug, axes?.legAxes)
      : null;

    const boneNames = new Set<string>();
    rig.traverse((object) => {
      const bone = object as THREE.Bone;
      if (bone.isBone) boneNames.add(bone.name);
    });
    this.missingBones = REQUIRED_BONES.filter((name) => !boneNames.has(name));

    if (debug) {
      if (this.missingBones.length) {
        console.error('❌ MotionDriver 缺少必需骨骼:', this.missingBones);
      } else {
        console.log('✅ MotionDriver 骨骼契约通过');
      }
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  update(dt: number, frame: MocapFrame): void {
    if (!this.enabled) return;
    if (!Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(dt, 0.1);

    this.torso.update(step, frame);
    this.rig.updateMatrixWorld(true);

    this.arms.update(step, frame);
    this.rig.updateMatrixWorld(true);

    this.hands?.update(step, frame);
    this.rig.updateMatrixWorld(true);

    this.legs?.update(step, frame);
  }

  reset(): void {
    this.torso.reset();
    this.arms.reset();
    this.hands?.reset();
    this.legs?.reset();
    this.rig.updateMatrixWorld(true);
  }
}
