import * as THREE from 'three';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createGildedSconce, type SconceAsset } from './GildedSconce';

function meshes(group: THREE.Group): THREE.Mesh[] {
  const result: THREE.Mesh[] = [];
  group.traverse((object) => {
    if (object instanceof THREE.Mesh) result.push(object);
  });
  return result;
}

describe('GildedSconce', () => {
  let asset: SconceAsset;
  beforeAll(() => { asset = createGildedSconce(); });
  afterEach(() => {
    asset.setSurface('gilded');
    asset.setLit(true);
  });
  afterAll(() => { asset.dispose(); });

  it('在无 DOM 环境生成约两米高的独立三烛资产', () => {
    const box = new THREE.Box3().setFromObject(asset.group);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(1.4);
    expect(size.x).toBeLessThan(1.55);
    expect(size.y).toBeGreaterThan(1.9);
    expect(size.y).toBeLessThan(2.05);
    expect(size.z).toBeGreaterThan(0.8);
    expect(size.z).toBeLessThan(0.95);
    expect(box.min.z).toBeGreaterThanOrEqual(0);
    expect(asset.flamePositions).toHaveLength(3);
    expect(asset.flamePositions[0].x).toBe(-asset.flamePositions[1].x);
    expect(asset.flamePositions[2].y).toBeGreaterThan(asset.flamePositions[0].y);
    let lights = 0;
    asset.group.traverse((object) => { if (object instanceof THREE.Light) lights++; });
    expect(lights).toBe(0);
  });

  it('所有顶点、法线、UV 与包围体均为有限值', () => {
    for (const mesh of meshes(asset.group)) {
      for (const key of ['position', 'normal', 'uv']) {
        expect(Array.from(mesh.geometry.attributes[key].array).every(Number.isFinite)).toBe(true);
      }
      mesh.geometry.computeBoundingSphere();
      expect(Number.isFinite(mesh.geometry.boundingSphere!.radius)).toBe(true);
      const index = mesh.geometry.index;
      if (index) expect(Array.from(index.array).every((value) => value >= 0 && value < mesh.geometry.attributes.position.count)).toBe(true);
    }
  });

  it('棱槽曲面 UV 接缝两侧具有一致法线', () => {
    const mesh = meshes(asset.group).find((object) => object.name === 'Satin ormolu')!;
    const { position, normal, uv } = mesh.geometry.attributes;
    const firstColumn = new Map<string, number>();
    const key = (index: number): string => [position.getX(index), position.getY(index), position.getZ(index), uv.getY(index)]
      .map((value) => value.toFixed(5)).join(',');
    for (let i = 0; i < position.count; i++) {
      if (uv.getX(i) === 0 && uv.getY(i) > 0.001 && uv.getY(i) < 0.999) firstColumn.set(key(i), i);
    }
    let checked = 0;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      if (uv.getX(i) !== 1) continue;
      const first = firstColumn.get(key(i));
      if (first === undefined) continue;
      a.fromBufferAttribute(normal, first);
      b.fromBufferAttribute(normal, i);
      expect(a.dot(b)).toBeGreaterThan(0.999);
      checked++;
    }
    expect(checked).toBeGreaterThan(200);
  });

  it('按材质合批且统计与真实几何一致', () => {
    const all = meshes(asset.group);
    const triangles = all.reduce((sum, mesh) => sum + (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3, 0);
    const vertices = all.reduce((sum, mesh) => sum + mesh.geometry.attributes.position.count, 0);
    const materials = new Set(all.map((mesh) => mesh.material));
    expect(asset.metrics).toEqual({ triangles, vertices, drawCalls: all.length, materials: materials.size });
    expect(asset.metrics.triangles).toBeLessThan(120_000);
    expect(asset.metrics.drawCalls).toBeLessThanOrEqual(12);
    expect(asset.metrics.materials).toBe(8);
    expect(vertices).toBeLessThan(triangles * 1.5);
  });

  it('素模与线框检查不改变几何，切回鎏金恢复原材质', () => {
    const structural = asset.group.children.filter((object): object is THREE.Mesh => object instanceof THREE.Mesh);
    const originals = structural.map((mesh) => ({ material: mesh.material, geometry: mesh.geometry }));
    asset.setSurface('clay');
    structural.forEach((mesh, i) => {
      expect((mesh.material as THREE.Material).name).toBe('Clay inspection');
      expect(mesh.geometry).toBe(originals[i].geometry);
    });
    asset.setSurface('wireframe');
    structural.forEach((mesh) => expect((mesh.material as THREE.MeshBasicMaterial).wireframe).toBe(true));
    asset.setSurface('gilded');
    structural.forEach((mesh, i) => expect(mesh.material).toBe(originals[i].material));
  });

  it('检查模式隐藏烛焰，熄灯状态跨材质切换保留', () => {
    const flames = asset.group.children.filter((object) => object.name.startsWith('Candle flame'));
    expect(flames).toHaveLength(3);
    asset.setSurface('clay');
    expect(flames.every((object) => !object.visible)).toBe(true);
    asset.setLit(false);
    asset.setSurface('gilded');
    expect(flames.every((object) => !object.visible)).toBe(true);
    asset.setLit(true);
    expect(flames.every((object) => object.visible)).toBe(true);
  });

  it('火焰更新保持安装锚点和静态几何不变', () => {
    const positions = asset.flamePositions.map((point) => point.clone());
    const all = meshes(asset.group);
    const geometries = all.map((mesh) => mesh.geometry);
    for (const elapsed of [0, 0.016, 2, 1000]) asset.update(elapsed);
    asset.flamePositions.forEach((point, i) => expect(point.equals(positions[i])).toBe(true));
    all.forEach((mesh, i) => expect(mesh.geometry).toBe(geometries[i]));
    const flames = asset.group.children.filter((object) => object.name.startsWith('Candle flame'));
    flames.forEach((object) => {
      expect(object.scale.y).toBeGreaterThan(0.95);
      expect(object.scale.y).toBeLessThan(1.05);
      expect(Math.abs(object.rotation.z)).toBeLessThan(0.061);
    });
  });

  it('独立实例不共享可变材质，销毁释放纹理和几何', () => {
    const other = createGildedSconce();
    expect(other.metrics).toEqual(asset.metrics);
    const all = meshes(other.group);
    const source = meshes(asset.group);
    all.forEach((mesh, i) => expect(mesh.material).not.toBe(source[i].material));
    const geometries = new Set(all.map((mesh) => mesh.geometry));
    const textures = new Set<THREE.Texture>();
    all.forEach((mesh) => {
      const material = mesh.material as THREE.MeshStandardMaterial;
      if (material.bumpMap) textures.add(material.bumpMap);
      if (material.roughnessMap) textures.add(material.roughnessMap);
    });
    let geometryDisposals = 0;
    let textureDisposals = 0;
    geometries.forEach((geometry) => geometry.addEventListener('dispose', () => geometryDisposals++));
    textures.forEach((texture) => texture.addEventListener('dispose', () => textureDisposals++));
    other.dispose();
    expect(geometryDisposals).toBe(geometries.size);
    expect(textureDisposals).toBe(textures.size);
    expect(other.group.children).toHaveLength(0);
    expect(asset.group.children.length).toBeGreaterThan(0);
  });
});
