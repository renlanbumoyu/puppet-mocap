import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  createTheaterStage,
  STAGE_BOUNDS,
  STAGE_PALETTE,
} from './TheaterStage';

function mainCurtains(group: THREE.Group): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (
      geo.attributes.position?.count === 1035 &&
      mat.color?.getHexString() === STAGE_PALETTE.velvet.slice(1)
    ) {
      out.push(mesh);
    }
  });
  return out;
}

function minXAbs(mesh: THREE.Mesh): number {
  const pos = mesh.geometry.attributes.position;
  let min = Infinity;
  for (let i = 0; i < pos.count; i++) {
    min = Math.min(min, Math.abs(pos.getX(i)));
  }
  return min;
}

describe('TheaterStage', () => {
  it('生成舞台组与追光，且不引入骨骼', () => {
    const stage = createTheaterStage();
    expect(stage.group.children.length).toBeGreaterThan(20);
    expect(stage.spot).toBeInstanceOf(THREE.SpotLight);
    let bones = 0;
    stage.group.traverse((o) => {
      if ((o as THREE.Bone).isBone) bones += 1;
    });
    expect(bones).toBe(0);
    stage.dispose();
  });

  it('幕布闭合时遮到中线，全开时让出中央', () => {
    const stage = createTheaterStage();
    const curtains = mainCurtains(stage.group);
    expect(curtains.length).toBe(2);

    stage.setCurtain(0);
    for (const c of curtains) expect(minXAbs(c)).toBeLessThan(0.06);

    stage.setCurtain(1);
    for (const c of curtains) expect(minXAbs(c)).toBeGreaterThan(1.5);
    stage.dispose();
  });

  it('幕布顶点无 NaN，开合端点精确', () => {
    const stage = createTheaterStage();
    const curtains = mainCurtains(stage.group);
    for (const open of [0, 0.5, 1]) {
      stage.setCurtain(open);
      for (const c of curtains) {
        const pos = c.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          expect(Number.isFinite(pos.getX(i))).toBe(true);
          expect(Number.isFinite(pos.getY(i))).toBe(true);
          expect(Number.isFinite(pos.getZ(i))).toBe(true);
        }
      }
    }
    expect(stage.look.curtainOpen).toBe(1);
    stage.dispose();
  });

  it('脚灯 12 盏', () => {
    const stage = createTheaterStage();
    let lenses = 0;
    stage.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mesh.isMesh && mat.emissive?.getHexString() === STAGE_PALETTE.footlight.slice(1)) {
        lenses += 1;
      }
    });
    expect(lenses).toBe(12);
    stage.dispose();
  });

  it('扩大后的躲避包络不穿台口', () => {
    const stageRadius = 1.8;
    const maxHeight = 1.2;
    const armHalfSpan = 0.7;
    const barOffset = 1.97;
    const baseY = 0.05;
    expect(stageRadius + armHalfSpan).toBeLessThan(STAGE_BOUNDS.openingHalfWidth);
    expect(baseY + maxHeight + barOffset).toBeLessThan(STAGE_BOUNDS.openingHeight);
  });

  it('setLook 更新灯光与体积光，update 不产生 NaN', () => {
    const stage = createTheaterStage();
    stage.setLook({ spotIntensity: 80, godRay: 0.1, dust: 1, footlight: 1.5 });
    expect(stage.look.spotIntensity).toBe(80);
    expect(stage.spot.intensity).toBeGreaterThan(0);
    stage.update(1 / 60, 2.5);
    const dust = stage.group.children.find(
      (o) => (o as THREE.Points).isPoints,
    ) as THREE.Points;
    const pos = dust.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      expect(Number.isFinite(pos.getY(i))).toBe(true);
    }
    stage.dispose();
  });
});