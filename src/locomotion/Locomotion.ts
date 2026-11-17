import * as THREE from 'three';
import type { GestureIntent } from '../gesture/GestureTypes';
import {
  DEFAULT_LOCOMOTION_TUNING,
  type LocomotionTuning,
} from './LocomotionTuning';

export interface LocomotionState {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

function moveTowards(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
}

export class Locomotion {
  private readonly basePosition = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private tuning: LocomotionTuning;

  constructor(
    private readonly root: THREE.Object3D,
    tuning: Partial<LocomotionTuning> = {},
  ) {
    this.basePosition.copy(root.position);
    this.tuning = { ...DEFAULT_LOCOMOTION_TUNING, ...tuning };
  }

  get state(): LocomotionState {
    return {
      x: this.root.position.x,
      y: this.root.position.y,
      vx: this.velocity.x,
      vy: this.velocity.y,
    };
  }

  get settings(): Readonly<LocomotionTuning> {
    return this.tuning;
  }

  setTuning(patch: Partial<LocomotionTuning>): void {
    this.tuning = { ...this.tuning, ...patch };
  }

  update(dt: number, intent: GestureIntent): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(dt, 0.1);

    const targetVx = intent.dx * this.tuning.horizontalSpeed;
    const targetVy = intent.dy * this.tuning.verticalSpeed;

    this.velocity.x = moveTowards(
      this.velocity.x,
      targetVx,
      this.tuning.horizontalAcceleration * step,
    );
    this.velocity.y = moveTowards(
      this.velocity.y,
      targetVy,
      this.tuning.verticalAcceleration * step,
    );

    const minX = this.basePosition.x - this.tuning.stageRadius;
    const maxX = this.basePosition.x + this.tuning.stageRadius;
    const minY = this.basePosition.y;
    const maxY = this.basePosition.y + this.tuning.maxHeight;

    const nextX = THREE.MathUtils.clamp(
      this.root.position.x + this.velocity.x * step,
      minX,
      maxX,
    );
    const nextY = THREE.MathUtils.clamp(
      this.root.position.y + this.velocity.y * step,
      minY,
      maxY,
    );

    if (nextX === minX || nextX === maxX) this.velocity.x = 0;
    if (nextY === minY || nextY === maxY) this.velocity.y = 0;

    this.root.position.x = nextX;
    this.root.position.y = nextY;
  }

  reset(): void {
    this.root.position.copy(this.basePosition);
    this.velocity.set(0, 0, 0);
  }
}
