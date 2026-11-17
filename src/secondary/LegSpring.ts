import * as THREE from 'three';
import type { Marionette } from '../puppet/createMarionette';
import { computeLegTargets, LEG_LIMITS, SUSPENDED_HANG, type HangPose } from './LegTargets';
import type { SpringMotion } from './RootMotion';
import { ScalarSpring } from './ScalarSpring';

const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const MAX_STEP = 0.1;

interface LegSprings {
  pitch: ScalarSpring;
  roll: ScalarSpring;
  knee: ScalarSpring;
  foot: ScalarSpring;
}

interface LegBones {
  thigh: THREE.Bone;
  shin: THREE.Bone;
  foot: THREE.Bone;
  restThigh: THREE.Quaternion;
  restShin: THREE.Quaternion;
  restFoot: THREE.Quaternion;
}

function makeSprings(): LegSprings {
  return {
    pitch: new ScalarSpring({
      stiffness: 70,
      damping: 9,
      maxOmega: 12,
      min: -LEG_LIMITS.maxPitch,
      max: LEG_LIMITS.maxPitch,
    }),
    roll: new ScalarSpring({
      stiffness: 55,
      damping: 8,
      maxOmega: 10,
      min: -LEG_LIMITS.maxRoll,
      max: LEG_LIMITS.maxRoll,
    }),
    knee: new ScalarSpring({
      stiffness: 80,
      damping: 9,
      maxOmega: 12,
      min: 0,
      max: LEG_LIMITS.maxKnee,
    }),
    foot: new ScalarSpring({
      stiffness: 55,
      damping: 10,
      maxOmega: 8,
      min: -LEG_LIMITS.maxFoot,
      max: LEG_LIMITS.maxFoot,
    }),
  };
}

export class LegSpring {
  private time = 0;
  private enabled = true;
  private phaseEnabled = true;
  private hangPose: HangPose = { ...SUSPENDED_HANG };

  private readonly hips: THREE.Bone | null;
  private readonly legs: Record<'L' | 'R', LegBones | null>;
  private readonly springs: Record<'L' | 'R', LegSprings>;
  private readonly hipsQuat = new THREE.Quaternion();
  private readonly hipsQuatInv = new THREE.Quaternion();
  private readonly vLocal = new THREE.Vector3();
  private readonly aLocal = new THREE.Vector3();
  private readonly qx = new THREE.Quaternion();
  private readonly qz = new THREE.Quaternion();

  constructor(private readonly marionette: Marionette) {
    this.hips = marionette.bones.get('hips') ?? null;
    this.legs = { L: this.readLeg('L'), R: this.readLeg('R') };
    this.springs = { L: makeSprings(), R: makeSprings() };
  }

  private readLeg(side: 'L' | 'R'): LegBones | null {
    const thigh = this.marionette.bones.get(`thigh${side}`);
    const shin = this.marionette.bones.get(`shin${side}`);
    const foot = this.marionette.bones.get(`foot${side}`);
    const restThigh = this.marionette.restQuaternions.get(`thigh${side}`);
    const restShin = this.marionette.restQuaternions.get(`shin${side}`);
    const restFoot = this.marionette.restQuaternions.get(`foot${side}`);
    if (!thigh || !shin || !foot || !restThigh || !restShin || !restFoot) {
      return null;
    }
    restThigh.normalize();
    restShin.normalize();
    restFoot.normalize();
    return { thigh, shin, foot, restThigh, restShin, restFoot };
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.reset();
  }

  setPhaseEnabled(on: boolean): void {
    this.phaseEnabled = on;
  }

  setHangPose(pose: Partial<HangPose>): void {
    this.hangPose = { ...this.hangPose, ...pose };
  }

  getHangPose(): Readonly<HangPose> {
    return this.hangPose;
  }

  reset(): void {
    this.time = 0;
    for (const side of ['L', 'R'] as const) {
      const springs = this.springs[side];
      springs.pitch.reset();
      springs.roll.reset();
      springs.knee.reset();
      springs.foot.reset();
      const leg = this.legs[side];
      if (!leg) continue;
      leg.thigh.quaternion.copy(leg.restThigh);
      leg.shin.quaternion.copy(leg.restShin);
      leg.foot.quaternion.copy(leg.restFoot);
    }
  }

  update(dt: number, motion: SpringMotion): void {
    if (!this.enabled) return;
    if (!Number.isFinite(dt) || dt <= 0) return;
    if (!this.hips) return;
    const step = Math.min(dt, MAX_STEP);
    this.time += step;

    this.hips.updateWorldMatrix(true, false);
    this.hips.getWorldQuaternion(this.hipsQuat);
    this.hipsQuatInv.copy(this.hipsQuat).invert();
    this.vLocal.copy(motion.velocity).applyQuaternion(this.hipsQuatInv);
    this.aLocal.copy(motion.acceleration).applyQuaternion(this.hipsQuatInv);

    for (const side of ['L', 'R'] as const) {
      const leg = this.legs[side];
      if (!leg) continue;
      const springs = this.springs[side];
      const targets = computeLegTargets(this.vLocal, this.aLocal, this.time, {
        side,
        phaseEnabled: this.phaseEnabled,
        hangPose: this.hangPose,
      });

      const pitch = springs.pitch.step(targets.pitch, step);
      const roll = springs.roll.step(targets.roll, step);
      const knee = springs.knee.step(targets.knee, step);
      const foot = springs.foot.step(targets.foot, step);

      this.qx.setFromAxisAngle(AXIS_X, pitch);
      this.qz.setFromAxisAngle(AXIS_Z, roll);
      leg.thigh.quaternion.copy(leg.restThigh).multiply(this.qx).multiply(this.qz);

      this.qx.setFromAxisAngle(AXIS_X, knee);
      leg.shin.quaternion.copy(leg.restShin).multiply(this.qx);

      this.qx.setFromAxisAngle(AXIS_X, foot);
      leg.foot.quaternion.copy(leg.restFoot).multiply(this.qx);
    }
  }

  debugSnapshot(): {
    enabled: boolean;
    time: number;
    legs: Record<
      'L' | 'R',
      { pitchDeg: number; rollDeg: number; kneeDeg: number; footDeg: number }
    >;
  } {
    const read = (side: 'L' | 'R') => {
      const springs = this.springs[side];
      return {
        pitchDeg: THREE.MathUtils.radToDeg(springs.pitch.value),
        rollDeg: THREE.MathUtils.radToDeg(springs.roll.value),
        kneeDeg: THREE.MathUtils.radToDeg(springs.knee.value),
        footDeg: THREE.MathUtils.radToDeg(springs.foot.value),
      };
    };
    return {
      enabled: this.enabled,
      time: this.time,
      legs: { L: read('L'), R: read('R') },
    };
  }
}
