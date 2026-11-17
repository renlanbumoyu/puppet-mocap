import * as THREE from 'three';
import type { Marionette, SpringBoneData } from './createMarionette';

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);
const MAX_OMEGA = 20;
const FORWARD_BIAS = 0.04;
const STEP_CLAMP = 0.25;

function applyAngularSpring(
  spring: SpringBoneData,
  wind: THREE.Vector3,
  dt: number,
): void {
  const parent = spring.bone.parent;
  if (!parent) return;
  parent.updateWorldMatrix(true, false);

  const parentWorldQuat = parent.getWorldQuaternion(new THREE.Quaternion());
  const restWorld = spring.restDirLocal
    .clone()
    .applyQuaternion(parentWorldQuat)
    .normalize();

  const targetWorld = restWorld
    .clone()
    .addScaledVector(DOWN, spring.gravity)
    .addScaledVector(wind, spring.windScale)
    .addScaledVector(FORWARD, FORWARD_BIAS)
    .normalize();

  const targetLocal = targetWorld
    .clone()
    .applyQuaternion(parentWorldQuat.clone().invert())
    .normalize();
  const targetQuat = new THREE.Quaternion().setFromUnitVectors(UP, targetLocal);

  const current = spring.bone.quaternion;
  const error = targetQuat.clone().multiply(current.clone().invert());
  if (error.w < 0) {
    error.x = -error.x;
    error.y = -error.y;
    error.z = -error.z;
    error.w = -error.w;
  }
  const angle = 2 * Math.acos(THREE.MathUtils.clamp(error.w, -1, 1));
  if (angle < 1e-5) return;

  const sinHalf = Math.sqrt(Math.max(1 - error.w * error.w, 1e-8));
  const axis = new THREE.Vector3(error.x, error.y, error.z).divideScalar(sinHalf);
  if (axis.lengthSq() < 1e-8) return;
  axis.normalize();

  spring.velocity.addScaledVector(axis, angle * spring.stiffness * dt);
  spring.velocity.multiplyScalar(Math.exp(-spring.damping * dt));
  if (spring.velocity.length() > MAX_OMEGA) {
    spring.velocity.setLength(MAX_OMEGA);
  }

  const speed = spring.velocity.length();
  if (speed < 1e-6) return;
  const step = new THREE.Quaternion().setFromAxisAngle(
    spring.velocity.clone().normalize(),
    Math.min(speed * dt, STEP_CLAMP),
  );
  spring.bone.quaternion.premultiply(step).normalize();
}

function applyRingSpring(spring: SpringBoneData, t: number, dt: number): void {
  const target = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(
      Math.sin(t * 0.8) * 0.075,
      0,
      Math.cos(t * 0.65) * 0.055,
      'XYZ',
    ),
  );
  const current = spring.bone.quaternion;
  const error = target.clone().multiply(current.clone().invert());
  if (error.w < 0) {
    error.x = -error.x;
    error.y = -error.y;
    error.z = -error.z;
    error.w = -error.w;
  }
  const angle = 2 * Math.acos(THREE.MathUtils.clamp(error.w, -1, 1));
  if (angle < 1e-5) return;

  const sinHalf = Math.sqrt(Math.max(1 - error.w * error.w, 1e-8));
  const axis = new THREE.Vector3(error.x, error.y, error.z).divideScalar(sinHalf);
  if (axis.lengthSq() < 1e-8) return;
  axis.normalize();

  spring.velocity.addScaledVector(axis, angle * spring.stiffness * dt);
  spring.velocity.multiplyScalar(Math.exp(-spring.damping * dt));
  if (spring.velocity.length() > MAX_OMEGA) {
    spring.velocity.setLength(MAX_OMEGA);
  }

  const speed = spring.velocity.length();
  if (speed < 1e-6) return;
  const step = new THREE.Quaternion().setFromAxisAngle(
    spring.velocity.clone().normalize(),
    Math.min(speed * dt, STEP_CLAMP),
  );
  spring.bone.quaternion.premultiply(step).normalize();
}

/** 轻量假物理：围巾尾和挂环的角弹簧，仅改局部旋转，不是玩法输入。 */
export class MarionetteSprings {
  private time = 0;
  private enabled = true;

  constructor(private readonly marionette: Marionette) {}

  get isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.reset();
  }

  reset(): void {
    for (const chain of this.marionette.springs) {
      for (const spring of chain.springs) {
        spring.bone.quaternion.copy(spring.restQuat);
        spring.velocity.set(0, 0, 0);
      }
    }
    const ring = this.marionette.ringSpring;
    if (ring) {
      ring.bone.quaternion.copy(ring.restQuat);
      ring.velocity.set(0, 0, 0);
    }
  }

  update(dt: number): void {
    if (!this.enabled) return;
    if (!Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(dt, 0.1);
    this.time += step;

    const wind = new THREE.Vector3(
      Math.sin(this.time * 1.1) * 0.22 + 0.05,
      Math.sin(this.time * 0.7) * 0.03,
      0,
    );

    for (const chain of this.marionette.springs) {
      const localWind = wind.clone().multiplyScalar(Math.cos(chain.phase) * 0.5 + 0.5);
      for (const spring of chain.springs) {
        applyAngularSpring(spring, localWind, step);
      }
    }

    const ring = this.marionette.ringSpring;
    if (ring) applyRingSpring(ring, this.time, step);
  }
}
