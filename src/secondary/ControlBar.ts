import * as THREE from 'three';
import type { SpringMotion } from './RootMotion';
import { ScalarSpring } from './ScalarSpring';
import type { Vec3Like } from './Rope';

const G = 9.8;
const TILT_LIMIT = (35 * Math.PI) / 180;

export interface ControlBarOptions {
  height?: number;
  behind?: number;
  stiffness?: number;
  damping?: number;
  tiltStiffness?: number;
  tiltDamping?: number;
  visible?: boolean;
}

export class ControlBar {
  readonly group = new THREE.Group();
  private readonly height: number;
  private readonly behind: number;
  private readonly px: ScalarSpring;
  private readonly py: ScalarSpring;
  private readonly pz: ScalarSpring;
  private readonly tiltZ: ScalarSpring;
  private readonly tiltX: ScalarSpring;
  private enabled = true;
  private followBounds: Vec3Like | null = null;

  setFollowBounds(bounds: Vec3Like | null): void {
    this.followBounds = bounds;
  }

  constructor(initialRoot: Vec3Like, options: ControlBarOptions = {}) {
    this.height = options.height ?? 1.6;
    this.behind = options.behind ?? 0;
    const k = options.stiffness ?? 40;
    const c = options.damping ?? 8;
    const kt = options.tiltStiffness ?? 60;
    const ct = options.tiltDamping ?? 10;
    const pos = { stiffness: k, damping: c, maxOmega: 20, min: -10, max: 10 };
    const ang = {
      stiffness: kt,
      damping: ct,
      maxOmega: 20,
      min: -TILT_LIMIT,
      max: TILT_LIMIT,
    };
    this.px = new ScalarSpring(pos, initialRoot.x);
    this.py = new ScalarSpring(pos, initialRoot.y + this.height);
    this.pz = new ScalarSpring(pos, initialRoot.z + this.behind);
    this.tiltZ = new ScalarSpring(ang, 0);
    this.tiltX = new ScalarSpring(ang, 0);

    const wood = new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.7 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.4, metalness: 0.6 });
    const main = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.03, 0.03), wood);
    const cross = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.3), wood);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 10), brass);
    this.group.add(main, cross, knob);
    this.group.visible = options.visible !== false;
    this.syncTransform();
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.group.visible = on;
  }

  reset(root: Vec3Like): void {
    this.px.reset(root.x);
    this.py.reset(root.y + this.height);
    this.pz.reset(root.z + this.behind);
    this.tiltZ.reset(0);
    this.tiltX.reset(0);
    this.syncTransform();
  }

  update(dt: number, root: Vec3Like, motion: SpringMotion): void {
    if (!this.enabled) return;
    if (!Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(dt, 0.1);
    this.px.step(root.x, step);
    this.py.step(root.y + this.height, step);
    this.pz.step(root.z + this.behind, step);
    if (this.followBounds) {
      const limit = (spring: ScalarSpring, target: number, radius: number): void => {
        const bounded = THREE.MathUtils.clamp(spring.value, target - radius, target + radius);
        if (bounded !== spring.value) spring.reset(bounded);
      };
      limit(this.px, root.x, this.followBounds.x);
      limit(this.py, root.y + this.height, this.followBounds.y);
      limit(this.pz, root.z + this.behind, this.followBounds.z);
    }
    this.tiltZ.step(Math.atan(-motion.acceleration.x / G), step);
    this.tiltX.step(Math.atan(motion.acceleration.z / G), step);
    this.syncTransform();
  }

  private syncTransform(): void {
    this.group.position.set(this.px.value, this.py.value, this.pz.value);
    this.group.rotation.set(this.tiltX.value, 0, this.tiltZ.value);
    this.group.updateMatrixWorld(true);
  }

  anchorWorld(local: Vec3Like, out: THREE.Vector3): THREE.Vector3 {
    out.set(local.x, local.y, local.z);
    return this.group.localToWorld(out);
  }

  debugSnapshot(): {
    enabled: boolean;
    position: { x: number; y: number; z: number };
    tiltDeg: number;
    sideDeg: number;
  } {
    return {
      enabled: this.enabled,
      position: { x: this.px.value, y: this.py.value, z: this.pz.value },
      tiltDeg: THREE.MathUtils.radToDeg(this.tiltZ.value),
      sideDeg: THREE.MathUtils.radToDeg(this.tiltX.value),
    };
  }
}
