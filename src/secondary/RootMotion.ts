import * as THREE from 'three';

export interface SpringMotion {
  velocity: THREE.Vector3;
  acceleration: THREE.Vector3;
}

const MAX_STEP = 0.1;
const MAX_SPEED = 5;
const MAX_ACCELERATION = 20;
const ACCELERATION_FILTER = 8;

export class RootMotion implements SpringMotion {
  readonly velocity = new THREE.Vector3();
  readonly acceleration = new THREE.Vector3();

  private readonly current = new THREE.Vector3();
  private readonly previous = new THREE.Vector3();
  private readonly rawVelocity = new THREE.Vector3();
  private readonly rawAcceleration = new THREE.Vector3();
  private initialized = false;

  constructor(private readonly anchor: THREE.Object3D) {}

  reset(): void {
    this.initialized = false;
    this.velocity.set(0, 0, 0);
    this.acceleration.set(0, 0, 0);
  }

  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(dt, MAX_STEP);
    this.anchor.getWorldPosition(this.current);

    if (!this.initialized) {
      this.previous.copy(this.current);
      this.initialized = true;
      this.velocity.set(0, 0, 0);
      this.acceleration.set(0, 0, 0);
      return;
    }

    this.rawVelocity.copy(this.current).sub(this.previous).divideScalar(step);
    if (this.rawVelocity.length() > MAX_SPEED) {
      this.rawVelocity.setLength(MAX_SPEED);
    }

    this.rawAcceleration
      .copy(this.rawVelocity)
      .sub(this.velocity)
      .divideScalar(step);
    if (this.rawAcceleration.length() > MAX_ACCELERATION) {
      this.rawAcceleration.setLength(MAX_ACCELERATION);
    }

    const alpha = 1 - Math.exp(-ACCELERATION_FILTER * step);
    this.acceleration.lerp(this.rawAcceleration, alpha);
    if (this.acceleration.length() > MAX_ACCELERATION) {
      this.acceleration.setLength(MAX_ACCELERATION);
    }

    this.velocity.copy(this.rawVelocity);
    this.previous.copy(this.current);
  }

  snapshot(): { velocity: { x: number; y: number; z: number }; acceleration: { x: number; y: number; z: number } } {
    return {
      velocity: { x: this.velocity.x, y: this.velocity.y, z: this.velocity.z },
      acceleration: {
        x: this.acceleration.x,
        y: this.acceleration.y,
        z: this.acceleration.z,
      },
    };
  }
}
