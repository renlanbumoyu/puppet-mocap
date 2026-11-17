import * as THREE from 'three';
import { PoseFrame, POSE_INDEX, type LandmarkLike } from '../ik';
import { createGestureIntent, type GestureIntent, type GestureKind } from './GestureTypes';
import {
  buildGestureTargets,
  mergeGestureTuning,
  type DeepPartial,
  type GestureTargets,
  type GestureTuning,
  DEFAULT_GESTURE_TUNING,
} from './GestureTuning';

export type MoveGesture = 'left' | 'right' | 'up' | 'down';

export type GestureScores = Record<MoveGesture, number>;
export type GestureGates = Record<MoveGesture, boolean>;

export interface GestureResult {
  intent: GestureIntent;
  scores: GestureScores;
  gates: GestureGates;
  candidate: GestureKind;
  active: GestureKind;
  enterTimer: number;
  releaseTimer: number;
  cooldown: number;
}

interface ArmSample {
  a: THREE.Vector3;
  b: THREE.Vector3;
  wrist: THREE.Vector3;
}

interface PoseSample {
  left: ArmSample;
  right: ArmSample;
  shoulderWidth: number;
  shoulderCenter: THREE.Vector3;
}

const MOVE_GESTURES: MoveGesture[] = ['left', 'right', 'up', 'down'];

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function dotClamped(a: THREE.Vector3, b: THREE.Vector3): number {
  return Math.min(1, Math.max(-1, a.dot(b)));
}

function straight(a: THREE.Vector3, b: THREE.Vector3): number {
  return clamp01((dotClamped(a, b) - 0.7) / 0.25);
}

function bend(a: THREE.Vector3, b: THREE.Vector3): number {
  return clamp01((0.8 - dotClamped(a, b)) / 0.3);
}

function emptyScores(): GestureScores {
  return { left: 0, right: 0, up: 0, down: 0 };
}

function emptyGates(): GestureGates {
  return { left: false, right: false, up: false, down: false };
}

export class GestureRecognizer {
  private readonly poseFrame = new PoseFrame();
  private readonly smoothed = {
    left: { a: new THREE.Vector3(), b: new THREE.Vector3() },
    right: { a: new THREE.Vector3(), b: new THREE.Vector3() },
  };
  private readonly pointL2 = new THREE.Vector2();
  private readonly pointR2 = new THREE.Vector2();

  private tuning: GestureTuning;
  private targets: GestureTargets;
  private scoreEnter: number;
  private scoreExit: number;

  private active: GestureKind = 'none';
  private enterTimer = 0;
  private releaseTimer = 0;
  private cooldown = 0;
  private lostTimer = 0;
  private smoothedReady = false;

  constructor(tuning: DeepPartial<GestureTuning> = {}) {
    this.tuning = mergeGestureTuning(DEFAULT_GESTURE_TUNING, tuning);
    this.targets = buildGestureTargets(this.tuning);
    this.scoreEnter = Math.cos((this.tuning.enterAngleDeg * Math.PI) / 180);
    this.scoreExit = Math.cos((this.tuning.exitAngleDeg * Math.PI) / 180);
    this.pointL2.set(this.targets.pointL.x, this.targets.pointL.z).normalize();
    this.pointR2.set(this.targets.pointR.x, this.targets.pointR.z).normalize();
  }

  get settings(): Readonly<GestureTuning> {
    return this.tuning;
  }

  setTuning(patch: DeepPartial<GestureTuning>): void {
    this.tuning = mergeGestureTuning(this.tuning, patch);
    this.targets = buildGestureTargets(this.tuning);
    this.scoreEnter = Math.cos((this.tuning.enterAngleDeg * Math.PI) / 180);
    this.scoreExit = Math.cos((this.tuning.exitAngleDeg * Math.PI) / 180);
    this.pointL2.set(this.targets.pointL.x, this.targets.pointL.z).normalize();
    this.pointR2.set(this.targets.pointR.x, this.targets.pointR.z).normalize();
  }

  reset(): void {
    this.active = 'none';
    this.enterTimer = 0;
    this.releaseTimer = 0;
    this.cooldown = 0;
    this.lostTimer = 0;
    this.smoothedReady = false;
  }

  update(
    dt: number,
    pose: LandmarkLike[] | null,
    aspect: number,
  ): GestureResult {
    if (!Number.isFinite(dt) || dt <= 0) {
      return this.result(emptyScores(), emptyGates(), 'none');
    }

    const step = Math.min(dt, 0.1);
    this.cooldown = Math.max(0, this.cooldown - step);

    const sample = this.readPose(pose, aspect);
    if (!sample) {
      this.enterTimer = 0;
      this.lostTimer += step;
      if (this.lostTimer >= this.tuning.timingsSec.lost) {
        this.active = 'none';
        this.releaseTimer = 0;
        this.cooldown = 0;
        this.smoothedReady = false;
      }
      return this.result(emptyScores(), emptyGates(), 'none');
    }

    this.lostTimer = 0;
    const alpha = 1 - Math.pow(1 - this.tuning.smoothing.alpha60, step * 60);
    this.smoothArm(sample.left, this.smoothed.left, alpha);
    this.smoothArm(sample.right, this.smoothed.right, alpha);
    this.smoothedReady = true;

    const aL = this.smoothed.left.a;
    const bL = this.smoothed.left.b;
    const aR = this.smoothed.right.a;
    const bR = this.smoothed.right.b;
    const targets = this.targets;
    const weights = this.tuning.weights;
    const gatesConfig = this.tuning.gates;

    const cXZ = (vector: THREE.Vector3, target: THREE.Vector2): number => {
      const length = Math.hypot(vector.x, vector.z);
      if (length < this.tuning.smoothing.projectionMin) return 0;
      return clamp01((vector.x * target.x + vector.z * target.y) / length);
    };

    const cYZ = (vector: THREE.Vector3, target: THREE.Vector2): number => {
      const length = Math.hypot(vector.y, vector.z);
      if (length < this.tuning.smoothing.projectionMin) return 0;
      return clamp01((vector.y * target.x + vector.z * target.y) / length);
    };

    const c3 = (vector: THREE.Vector3, target: THREE.Vector3): number =>
      clamp01(vector.dot(target));

    const scores: GestureScores = {
      left:
        weights.left.point * Math.min(cXZ(aL, this.pointL2), cXZ(bL, this.pointL2)) +
        weights.left.support *
          Math.min(c3(aR, targets.supportUpper), c3(bR, targets.supportFore)) +
        weights.left.straight * straight(aL, bL),
      right:
        weights.right.point *
          Math.min(cXZ(aR, this.pointR2), cXZ(bR, this.pointR2)) +
        weights.right.support *
          Math.min(c3(aL, targets.supportUpper), c3(bL, targets.supportFore)) +
        weights.right.straight * straight(aR, bR),
      up:
        weights.up.upper * Math.min(cYZ(aL, targets.upYZ), cYZ(aR, targets.upYZ)) +
        weights.up.fore * Math.min(cYZ(bL, targets.upYZ), cYZ(bR, targets.upYZ)) +
        weights.up.straight * Math.min(straight(aL, bL), straight(aR, bR)),
      down:
        weights.down.fore *
          Math.min(cYZ(bL, targets.downYZ), cYZ(bR, targets.downYZ)) +
        weights.down.bend * Math.min(bend(aL, bL), bend(aR, bR)),
    };

    const positionGate = this.tuning.enablePositionGate;
    const shoulderCenterX = sample.shoulderCenter.x;
    const wristThreshold = 0.15 * sample.shoulderWidth;

    const g = gatesConfig;
    const gates: GestureGates = {
      left:
        aL.x <= -g.pointForwardAbsMin &&
        bL.x <= -g.pointForwardAbsMin &&
        Math.abs(aL.y) <= g.pointAbsYMax &&
        straight(aL, bL) >= g.pointStraightMin &&
        aR.y <= g.supportUpperYMax &&
        dotClamped(aR, bR) <= g.supportElbowDotMax &&
        bR.z >= g.supportForeZMin &&
        (!positionGate || sample.left.wrist.x - shoulderCenterX <= -wristThreshold),
      right:
        aR.x >= g.pointForwardAbsMin &&
        bR.x >= g.pointForwardAbsMin &&
        Math.abs(aR.y) <= g.pointAbsYMax &&
        straight(aR, bR) >= g.pointStraightMin &&
        aL.y <= g.supportUpperYMax &&
        dotClamped(aL, bL) <= g.supportElbowDotMax &&
        bL.z >= g.supportForeZMin &&
        (!positionGate || sample.right.wrist.x - shoulderCenterX >= wristThreshold),
      up:
        aL.y >= g.upUpperYMin &&
        aR.y >= g.upUpperYMin &&
        bL.y >= g.upForeYMin &&
        bR.y >= g.upForeYMin &&
        Math.abs(aL.x) <= g.upArmAbsXMax &&
        Math.abs(aR.x) <= g.upArmAbsXMax &&
        straight(aL, bL) >= g.upStraightMin &&
        straight(aR, bR) >= g.upStraightMin,
      down:
        bL.y <= g.downForeYMax &&
        bR.y <= g.downForeYMax &&
        bL.z >= g.downForeZMin &&
        bR.z >= g.downForeZMin &&
        aL.y <= g.downUpperYMax &&
        aR.y <= g.downUpperYMax &&
        aL.z >= g.downUpperZMin &&
        aR.z >= g.downUpperZMin &&
        dotClamped(aL, bL) <= g.downElbowDotMax &&
        dotClamped(aR, bR) <= g.downElbowDotMax,
    };

    let candidate: MoveGesture = 'left';
    let best = -Infinity;
    let second = -Infinity;
    for (const kind of MOVE_GESTURES) {
      const score = scores[kind];
      if (score > best) {
        second = best;
        best = score;
        candidate = kind;
      } else if (score > second) {
        second = score;
      }
    }

    const eligible =
      gates[candidate] &&
      scores[candidate] >= this.scoreEnter &&
      scores[candidate] - second >= this.tuning.margin;

    this.updateState(step, candidate, scores, eligible);

    return this.result(scores, gates, candidate);
  }

  private updateState(
    step: number,
    candidate: MoveGesture,
    scores: GestureScores,
    eligible: boolean,
  ): void {
    if (eligible) {
      if (this.active === candidate) {
        this.enterTimer = 0;
        this.releaseTimer = 0;
        return;
      }

      if (this.cooldown > 0) {
        this.enterTimer = 0;
        return;
      }

      this.enterTimer += step;
      if (this.enterTimer >= this.tuning.timingsSec.holdEnter) {
        this.active = candidate;
        this.enterTimer = 0;
        this.releaseTimer = 0;
        this.cooldown = this.tuning.timingsSec.cooldown;
      }
      return;
    }

    this.enterTimer = 0;
    if (this.active === 'none') {
      this.releaseTimer = 0;
      return;
    }

    if (scores[this.active] < this.scoreExit) {
      this.releaseTimer += step;
      if (this.releaseTimer >= this.tuning.timingsSec.holdExit) {
        this.active = 'none';
        this.releaseTimer = 0;
        this.cooldown = this.tuning.timingsSec.cooldown;
      }
    } else {
      this.releaseTimer = 0;
    }
  }

  private result(
    scores: GestureScores,
    gates: GestureGates,
    candidate: GestureKind,
  ): GestureResult {
    const confidence =
      this.active === 'none' ? 0 : scores[this.active] ?? 0;
    return {
      intent: createGestureIntent(this.active, confidence),
      scores,
      gates,
      candidate,
      active: this.active,
      enterTimer: this.enterTimer,
      releaseTimer: this.releaseTimer,
      cooldown: this.cooldown,
    };
  }

  private smoothArm(
    sample: ArmSample,
    smoothed: { a: THREE.Vector3; b: THREE.Vector3 },
    alpha: number,
  ): void {
    if (!this.smoothedReady) {
      smoothed.a.copy(sample.a);
      smoothed.b.copy(sample.b);
      return;
    }
    smoothed.a.lerp(sample.a, alpha).normalize();
    smoothed.b.lerp(sample.b, alpha).normalize();
  }

  private readPose(
    pose: LandmarkLike[] | null,
    aspect: number,
  ): PoseSample | null {
    if (!this.poseFrame.update(pose)) return null;

    const minVisibility = this.tuning.smoothing.visibilityMin;
    const indices = [
      POSE_INDEX.LEFT_SHOULDER,
      POSE_INDEX.LEFT_ELBOW,
      POSE_INDEX.LEFT_WRIST,
      POSE_INDEX.RIGHT_SHOULDER,
      POSE_INDEX.RIGHT_ELBOW,
      POSE_INDEX.RIGHT_WRIST,
    ];
    if (indices.some((index) => !this.poseFrame.has(index, minVisibility))) {
      return null;
    }

    const ratio =
      Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
    const corrected = (index: number): THREE.Vector3 => {
      const point = this.poseFrame.point(index)!;
      return new THREE.Vector3(point.x * ratio, point.y, point.z * ratio);
    };

    const shoulderL = corrected(POSE_INDEX.LEFT_SHOULDER);
    const elbowL = corrected(POSE_INDEX.LEFT_ELBOW);
    const wristL = corrected(POSE_INDEX.LEFT_WRIST);
    const shoulderR = corrected(POSE_INDEX.RIGHT_SHOULDER);
    const elbowR = corrected(POSE_INDEX.RIGHT_ELBOW);
    const wristR = corrected(POSE_INDEX.RIGHT_WRIST);

    const shoulderWidth = shoulderL.distanceTo(shoulderR);
    if (shoulderWidth <= 0.03) return null;

    const arm = (
      shoulder: THREE.Vector3,
      elbow: THREE.Vector3,
      wrist: THREE.Vector3,
    ): ArmSample => {
      const a = elbow.clone().sub(shoulder);
      const b = wrist.clone().sub(elbow);
      if (a.lengthSq() > 1e-12) a.normalize();
      if (b.lengthSq() > 1e-12) b.normalize();
      return { a, b, wrist };
    };

    return {
      left: arm(shoulderL, elbowL, wristL),
      right: arm(shoulderR, elbowR, wristR),
      shoulderWidth,
      shoulderCenter: shoulderL.clone().add(shoulderR).multiplyScalar(0.5),
    };
  }
}
