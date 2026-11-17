import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { Marionette } from '../puppet/createMarionette';
import type { ControlBar } from './ControlBar';
import { Rope, type Vec3Like } from './Rope';

export interface StringAttach {
  name: string;
  barLocal: Vec3Like;
  bone: string;
  slack?: number;
}

export const DEFAULT_ATTACHES: StringAttach[] = [
  { name: 'head', barLocal: { x: 0, y: 0, z: 0 }, bone: 'ringBone' },
  // rig 的 L 侧在世界 +x、R 侧在 −x（面向相机镜像），板挂点 x 须与骨骼同侧，否则丝线交叉
  { name: 'wristL', barLocal: { x: 0.28, y: 0, z: 0 }, bone: 'handL' },
  { name: 'wristR', barLocal: { x: -0.28, y: 0, z: 0 }, bone: 'handR' },
  { name: 'kneeL', barLocal: { x: 0.12, y: 0, z: 0.05 }, bone: 'shinL' },
  { name: 'kneeR', barLocal: { x: -0.12, y: 0, z: 0.05 }, bone: 'shinR' },
  { name: 'shoulderL', barLocal: { x: 0.22, y: 0, z: -0.03 }, bone: 'upper_armL' },
  { name: 'shoulderR', barLocal: { x: -0.22, y: 0, z: -0.03 }, bone: 'upper_armR' },
  { name: 'back', barLocal: { x: 0, y: 0, z: -0.1 }, bone: 'spine3' },
];

interface StringEntry {
  config: StringAttach;
  bone: THREE.Bone;
  rope: Rope;
  line: Line2;
  geometry: LineGeometry;
  material: LineMaterial;
}

function flatten(points: Vec3Like[]): number[] {
  const out: number[] = [];
  for (const p of points) out.push(p.x, p.y, p.z);
  return out;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

export class StringSet {
  readonly group = new THREE.Group();
  readonly entries: StringEntry[] = [];
  private enabled = true;
  private readonly scratchTop = new THREE.Vector3();
  private readonly scratchBottom = new THREE.Vector3();
  private readonly slackColor = new THREE.Color(0x8f9aa6);
  private readonly tautColor = new THREE.Color(0xf3f6fa);

  constructor(
    private readonly marionette: Marionette,
    private readonly bar: ControlBar,
    attaches: StringAttach[] = DEFAULT_ATTACHES,
    linewidth = 1.0,
  ) {
    marionette.root.updateMatrixWorld(true);
    for (const config of attaches) {
      const bone = marionette.bones.get(config.bone);
      if (!bone) continue;
      const top = bar.anchorWorld(config.barLocal, new THREE.Vector3());
      const bottom = bone.getWorldPosition(new THREE.Vector3());
      const rope = new Rope(top, bottom, {
        segments: 24,
        iterations: 16,
        slack: config.slack ?? 0.06,
      });
      const geometry = new LineGeometry();
      geometry.setPositions(flatten(rope.renderPoints()));
      const material = new LineMaterial({
        color: this.slackColor.getHex(),
        linewidth,
        transparent: true,
        opacity: 0.6,
      });
      material.resolution.set(1, 1);
      const line = new Line2(geometry, material);
      line.computeLineDistances();
      this.group.add(line);
      this.entries.push({ config, bone, rope, line, geometry, material });
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.group.visible = on;
  }

  setResolution(width: number, height: number): void {
    for (const entry of this.entries) entry.material.resolution.set(width, height);
  }

  update(dt: number): void {
    if (!this.enabled) return;
    this.marionette.root.updateMatrixWorld(true);
    for (const entry of this.entries) {
      this.bar.anchorWorld(entry.config.barLocal, this.scratchTop);
      entry.bone.getWorldPosition(this.scratchBottom);
      entry.rope.update(dt, this.scratchTop, this.scratchBottom);
      entry.geometry.setPositions(flatten(entry.rope.renderPoints()));
      const t = smoothstep(THREE.MathUtils.clamp((entry.rope.tensionRatio - 0.8) / 0.2, 0, 1));
      entry.material.color.copy(this.slackColor).lerp(this.tautColor, t);
      entry.material.opacity = 0.6 + 0.35 * t;
    }
  }

  reset(): void {
    this.marionette.root.updateMatrixWorld(true);
    for (const entry of this.entries) {
      this.bar.anchorWorld(entry.config.barLocal, this.scratchTop);
      entry.bone.getWorldPosition(this.scratchBottom);
      entry.rope.reset(this.scratchTop, this.scratchBottom);
      entry.geometry.setPositions(flatten(entry.rope.renderPoints()));
      entry.material.color.copy(this.slackColor);
      entry.material.opacity = 0.6;
    }
  }

  debugSnapshot(): Array<{
    name: string;
    tensionRatio: number;
    maxResidual: number;
  }> {
    return this.entries.map((entry) => ({
      name: entry.config.name,
      tensionRatio: entry.rope.tensionRatio,
      maxResidual: entry.rope.maxResidual,
    }));
  }
}
