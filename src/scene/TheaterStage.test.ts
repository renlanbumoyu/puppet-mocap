import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTheaterStage, DEFAULT_LOOK, type TheaterStage } from './TheaterStage';
import { CURTAIN_LAYOUT, SIDE_CURTAINS, STAGE_BLOCKS, STAGE_BOUNDS, WU_PER_U, spotFootprint } from './StageLayout';

const stages: TheaterStage[] = [];
function makeStage(): TheaterStage {
  const stage = createTheaterStage();
  stages.push(stage);
  return stage;
}

afterEach(() => {
  stages.splice(0).forEach((stage) => stage.dispose());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function stubCanvasDocument(): void {
  const gradient = { addColorStop: vi.fn() };
  const context = {
    fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), bezierCurveTo: vi.fn(),
    quadraticCurveTo: vi.fn(), closePath: vi.fn(), arc: vi.fn(), ellipse: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), clip: vi.fn(),
    createLinearGradient: () => gradient, createRadialGradient: () => gradient,
  };
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => context }) });
}

function named<T extends THREE.Object3D = THREE.Mesh>(group: THREE.Object3D, name: string): T {
  const object = group.getObjectByName(name);
  expect(object, name).toBeDefined();
  return object as T;
}

function bounds(object: THREE.Object3D): THREE.Box3 {
  return new THREE.Box3().setFromObject(object);
}

function partBounds(mesh: THREE.Mesh, part: number): THREE.Box3 {
  mesh.updateWorldMatrix(true, false);
  const geometry = mesh.geometry;
  const range = geometry.groups[part];
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  for (let i = range.start; i < range.start + range.count; i++) {
    point.fromBufferAttribute(geometry.getAttribute('position'), geometry.index!.getX(i)).applyMatrix4(mesh.matrixWorld);
    box.expandByPoint(point);
  }
  return box;
}

function expectVector(actual: THREE.Vector3, expected: THREE.Vector3): void {
  expect(actual.x).toBeCloseTo(expected.x, 5);
  expect(actual.y).toBeCloseTo(expected.y, 5);
  expect(actual.z).toBeCloseTo(expected.z, 5);
}

function expectLayout(object: THREE.Object3D, center: readonly number[], size: readonly number[]): void {
  const box = bounds(object);
  expectVector(box.getCenter(new THREE.Vector3()), new THREE.Vector3(...center));
  expectVector(box.getSize(new THREE.Vector3()), new THREE.Vector3(...size));
}

function expectValidBounds(object: THREE.Mesh | THREE.Points): void {
  const geometry = object.geometry;
  expect(object.frustumCulled).toBe(true);
  expect(geometry.boundingBox).not.toBeNull();
  expect(geometry.boundingSphere).not.toBeNull();
  const box = geometry.boundingBox!;
  const sphere = geometry.boundingSphere!;
  expect(Number.isFinite(sphere.radius)).toBe(true);
  expect(sphere.radius).toBeGreaterThan(0);
  const position = geometry.getAttribute('position');
  const point = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    expect(point.toArray().every(Number.isFinite)).toBe(true);
    expect(box.containsPoint(point)).toBe(true);
    expect(point.distanceTo(sphere.center)).toBeLessThanOrEqual(sphere.radius + 1e-5);
  }
}

function expectValidInstanceBounds(mesh: THREE.InstancedMesh): void {
  expect(mesh.frustumCulled).toBe(true);
  expect(mesh.boundingBox).not.toBeNull();
  expect(mesh.boundingSphere).not.toBeNull();
  const box = mesh.boundingBox!;
  const sphere = mesh.boundingSphere!;
  expect(box.isEmpty()).toBe(false);
  expect([...box.min.toArray(), ...box.max.toArray(), ...sphere.center.toArray(), sphere.radius]
    .every(Number.isFinite)).toBe(true);
  expect(sphere.radius).toBeGreaterThan(0);
  const matrix = new THREE.Matrix4();
  const position = mesh.geometry.getAttribute('position');
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    for (let vertex = 0; vertex < position.count; vertex++) {
      const point = new THREE.Vector3().fromBufferAttribute(position, vertex).applyMatrix4(matrix);
      expect(box.distanceToPoint(point)).toBeLessThanOrEqual(1e-5);
      expect(point.distanceTo(sphere.center)).toBeLessThanOrEqual(sphere.radius + 1e-5);
    }
  }
}

function expectConeEquation(point: THREE.Vector3, spot: THREE.SpotLight): void {
  const axis = spot.target.position.clone().sub(spot.position).normalize();
  const ray = point.clone().sub(spot.position);
  expect(ray.dot(axis)).toBeGreaterThan(0);
  expect(ray.dot(axis) / ray.length()).toBeCloseTo(Math.cos(spot.angle), 5);
}

function expectSpotGeometry(stage: TheaterStage): void {
  stage.group.updateMatrixWorld(true);
  const cone = named(stage.group, 'god-ray');
  const position = cone.geometry.getAttribute('position');
  expectValidBounds(cone);
  expectVector(new THREE.Vector3().fromBufferAttribute(position, 0), stage.spot.position);
  expect(position.count).toBeGreaterThan(32);
  for (let i = 1; i < position.count; i++) {
    const point = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(cone.matrixWorld);
    expect(point.y).toBeCloseTo(STAGE_BOUNDS.floorY, 7);
    expectConeEquation(point, stage.spot);
  }
  const ellipse = spotFootprint(stage.spot.position, stage.spot.target.position, stage.spot.angle)!;
  const footprint = named(stage.group, 'spot-footprint');
  expectVector(footprint.position, ellipse.center);
  expect(footprint.scale.x).toBeCloseTo(ellipse.majorRadius, 7);
  expect(footprint.scale.y).toBeCloseTo(ellipse.minorRadius, 7);
  const rim = footprint.geometry.getAttribute('position');
  for (let i = 1; i < rim.count; i++) {
    const point = new THREE.Vector3().fromBufferAttribute(rim, i).applyMatrix4(footprint.matrixWorld);
    expect(point.y).toBeCloseTo(STAGE_BOUNDS.floorY, 6);
    expectConeEquation(point, stage.spot);
  }
  const dust = named<THREE.Points>(stage.group, 'spot-dust');
  expectValidBounds(dust);
  const points = dust.geometry.getAttribute('position');
  const axis = stage.spot.target.position.clone().sub(stage.spot.position).normalize();
  for (let i = 0; i < points.count; i++) {
    const point = new THREE.Vector3().fromBufferAttribute(points, i);
    expect(point.y).toBeGreaterThan(STAGE_BOUNDS.floorY);
    expect(point.y).toBeLessThan(stage.spot.position.y);
    const ray = point.sub(stage.spot.position);
    expect(ray.dot(axis) / ray.length()).toBeGreaterThanOrEqual(Math.cos(stage.spot.angle) - 1e-6);
  }
}

describe('TheaterStage layout and surfaces', () => {
  it('replaces architectural boxes while preserving named envelopes, three frame solids and six balconies', () => {
    const stage = makeStage();
    expect(stage.bounds).toBe(STAGE_BOUNDS);
    expect(stage.look.curtainOpen).toBe(1);
    expect(DEFAULT_LOOK.curtainOpen).toBe(1);
    for (const layout of STAGE_BLOCKS) {
      const mesh = named(stage.group, layout.name);
      if (layout.kind === 'floor' || layout.kind === 'cyc') {
        expect(mesh.geometry).toBeInstanceOf(THREE.BoxGeometry);
      } else {
        expect(mesh.geometry instanceof THREE.BoxGeometry).toBe(false);
        expect(mesh.geometry.getAttribute('color').count).toBe(mesh.geometry.getAttribute('position').count);
        expect(mesh.geometry.getAttribute('position').count).toBeGreaterThan(100);
        expect(mesh.geometry.boundingBox).not.toBeNull();
        expect(mesh.geometry.boundingSphere).not.toBeNull();
      }
      expect(mesh.children).toHaveLength(0);
      expectLayout(mesh, layout.center, layout.size);
    }
    expect(stage.group.children.filter((o) => /^frame-/.test(o.name))).toHaveLength(3);
    expect(stage.group.children.filter((o) => /^balcony-/.test(o.name))).toHaveLength(6);
    expect(stage.group.children.filter((o) => o.name === 'chandelier')).toHaveLength(1);
    stage.group.traverse((o) => expect(o).not.toBeInstanceOf(THREE.Bone));
  });

  it('shares a single opaque architectural material and stays within spatial draw and geometry budgets', () => {
    const stage = makeStage();
    const architecture = STAGE_BLOCKS.filter((block) => block.kind !== 'floor' && block.kind !== 'cyc');
    const materials = new Set<THREE.Material>();
    let architecturalTriangles = 0;
    let balconyTriangles = 0;
    for (const block of architecture) {
      const mesh = named(stage.group, block.name);
      const material = mesh.material as THREE.MeshStandardMaterial;
      materials.add(material);
      expect(material.vertexColors).toBe(true);
      expect(material.transparent).toBe(false);
      expect(mesh.castShadow).toBe(block.kind === 'frame' || block.kind === 'wall');
      expect(mesh.frustumCulled).toBe(true);
      const geometry = mesh.geometry;
      const triangles = (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
      architecturalTriangles += triangles;
      if (block.kind === 'balcony') balconyTriangles += triangles;
      if (block.kind === 'chandelier') expect(triangles).toBeLessThanOrEqual(12000);
      for (const key of ['position', 'normal', 'uv', 'color']) {
        expect(Array.from(geometry.getAttribute(key).array).every(Number.isFinite), `${block.name}/${key}`).toBe(true);
      }
      expect(Array.from(geometry.getAttribute('color').array).every((value) => value >= 0 && value <= 1)).toBe(true);
    }
    expect(materials.size).toBe(1);
    expect(architecturalTriangles).toBeLessThanOrEqual(65000);
    expect(balconyTriangles).toBeLessThanOrEqual(15000);
    let draws = 0;
    let triangles = 0;
    stage.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      draws += Array.isArray(object.material) ? object.geometry.groups.length : 1;
      triangles += (object.geometry.index?.count ?? object.geometry.getAttribute('position').count) / 3
        * (object instanceof THREE.InstancedMesh ? object.count : 1);
    });
    expect(draws).toBeLessThanOrEqual(60);
    expect(triangles).toBeLessThanOrEqual(110000);
  });

  it('leaves visible gaps through the chandelier instead of filling its envelope with an opaque slab', () => {
    const mesh = named(makeStage().group, 'chandelier');
    mesh.updateWorldMatrix(true, false);
    const box = bounds(mesh);
    const ray = new THREE.Raycaster();
    let hits = 0;
    const steps = 15;
    for (let row = 0; row < steps; row++) {
      for (let column = 0; column < steps; column++) {
        ray.set(new THREE.Vector3(
          THREE.MathUtils.lerp(box.min.x, box.max.x, (column + 0.5) / steps),
          THREE.MathUtils.lerp(box.min.y, box.max.y, (row + 0.5) / steps),
          box.max.z + 1,
        ), new THREE.Vector3(0, 0, -1));
        if (ray.intersectObject(mesh, false).length) hits++;
      }
    }
    expect(hits).toBeGreaterThan(10);
    expect(hits / (steps * steps)).toBeLessThan(0.6);
  });

  it('uses a shared full-resolution sRGB painted backdrop without adding stage textures', () => {
    stubCanvasDocument();
    const stage = makeStage();
    const material = named(stage.group, 'cyc').material as THREE.MeshBasicMaterial;
    expect(material.map!.image.width).toBe(2048);
    expect(material.map!.image.height).toBe(1024);
    expect(material.map!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(material.map!.generateMipmaps).toBe(true);
    expect(material.fog).toBe(false);
    expect(material.transparent).toBe(false);
  });

  it('leaves a 12 x 9 physical frame opening and seals the floor/cyc seam', () => {
    const stage = makeStage();
    expect(bounds(named(stage.group, 'frame--1')).max.x).toBeCloseTo(-6, 6);
    expect(bounds(named(stage.group, 'frame-1')).min.x).toBeCloseTo(6, 6);
    expect(bounds(named(stage.group, 'frame-lintel')).min.y).toBeCloseTo(9, 6);
    const floor = bounds(named(stage.group, 'floor'));
    const cyc = bounds(named(stage.group, 'cyc'));
    expect(floor.max.y).toBeCloseTo(0, 7);
    expect(floor.min.z).toBe(-6);
    expect(floor.max.z).toBe(2.5);
    expect(cyc.min.y).toBeCloseTo(floor.max.y, 6);
    expect(cyc.max.z).toBeCloseTo(floor.min.z, 6);
    expect(cyc.min.x).toBeCloseTo(floor.min.x, 6);
    expect(cyc.max.x).toBeCloseTo(floor.max.x, 6);
    const openingCenter = new THREE.Vector3(0, 4.5, STAGE_BOUNDS.prosceniumZ);
    for (const block of STAGE_BLOCKS) {
      expect(bounds(named(stage.group, block.name)).containsPoint(openingCenter)).toBe(false);
    }
  });

  it('shares three wood maps across the unchanged floor and apron box without a second color tint', () => {
    const stage = makeStage();
    const floor = named(stage.group, 'floor');
    const layout = STAGE_BLOCKS.find((block) => block.kind === 'floor')!;
    const original = new THREE.BoxGeometry(...layout.size);
    expect(Array.isArray(floor.material)).toBe(false);
    const material = floor.material as THREE.MeshStandardMaterial;
    expect(material.color.getHex()).toBe(0xffffff);
    expect(material.roughness).toBe(1);
    expect(material.metalness).toBe(0);
    expect(material.normalMapType).toBe(THREE.TangentSpaceNormalMap);
    for (const map of [material.map, material.normalMap, material.roughnessMap]) {
      expect(map).toBeInstanceOf(THREE.DataTexture);
      expect(map!.repeat.toArray()).toEqual([1, 1]);
      expect(map!.image.width).toBe(1024);
      expect(map!.image.height).toBe(1024);
    }
    expect(material.map!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(material.normalMap!.colorSpace).toBe(THREE.NoColorSpace);
    expect(material.roughnessMap!.colorSpace).toBe(THREE.NoColorSpace);
    expect(floor.geometry.index!.array).toEqual(original.index!.array);
    for (const attribute of ['position', 'normal']) {
      expect(floor.geometry.getAttribute(attribute).array).toEqual(original.getAttribute(attribute).array);
    }
    expect(floor.geometry.groups).toEqual(original.groups);
    expect(floor.geometry.index!.count / 3).toBe(12);
    expect(floor.castShadow).toBe(false);
    expect(floor.receiveShadow).toBe(true);
    expectLayout(floor, layout.center, layout.size);
    original.dispose();
  });

  it.each([
    ['right', 0, 1, 8.5, 0.1 * WU_PER_U],
    ['left', 0, -1, 8.5, 0.1 * WU_PER_U],
    ['top', 1, 1, 8.6 * WU_PER_U, 8.5],
    ['bottom', 1, -1, 8.6 * WU_PER_U, 8.5],
    ['front apron', 2, 1, 8.6 * WU_PER_U, 0.1 * WU_PER_U],
    ['back', 2, -1, 8.6 * WU_PER_U, 0.1 * WU_PER_U],
  ] as const)('keeps world-scale wood UVs on the %s face', (_face, axis, sign, width, height) => {
    const floor = named(makeStage().group, 'floor');
    const geometry = floor.geometry;
    const normals = geometry.getAttribute('normal');
    const positions = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');
    const vertices = Array.from({ length: positions.count }, (_, i) => i)
      .filter((i) => normals.getComponent(i, axis) === sign);
    expect(vertices).toHaveLength(4);
    const us = vertices.map((i) => uv.getX(i));
    const vs = vertices.map((i) => uv.getY(i));
    expect(Math.max(...us) - Math.min(...us)).toBeCloseTo(width / 3.2, 6);
    expect(Math.max(...vs) - Math.min(...vs)).toBeCloseTo(height / 1.6, 6);
    for (const i of vertices) {
      for (const j of vertices) {
        const du = Math.abs(uv.getX(i) - uv.getX(j));
        const dv = Math.abs(uv.getY(i) - uv.getY(j));
        const a = new THREE.Vector3().fromBufferAttribute(positions, i);
        const b = new THREE.Vector3().fromBufferAttribute(positions, j);
        expect(Math.hypot(du * 3.2, dv * 1.6)).toBeCloseTo(a.distanceTo(b), 5);
        if (axis === 1 && a.x === b.x) expect(du).toBe(0);
        if (axis === 1 && a.z === b.z) expect(dv).toBe(0);
      }
    }
  });

  it('joins top and front apron UVs at their common edge and does not animate them', () => {
    const stage = makeStage();
    const floor = named(stage.group, 'floor');
    const geometry = floor.geometry;
    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv');
    const frontTop = Array.from({ length: positions.count }, (_, i) => i)
      .filter((i) => normals.getZ(i) === 1 && positions.getY(i) > 0);
    expect(frontTop).toHaveLength(2);
    for (const i of frontTop) {
      const top = Array.from({ length: positions.count }, (_, j) => j).find((j) =>
        normals.getY(j) === 1 && positions.getX(i) === positions.getX(j) && positions.getZ(i) === positions.getZ(j));
      expect(top).toBeDefined();
      expect(uv.getX(i)).toBeCloseTo(uv.getX(top!), 7);
      expect(uv.getY(i)).toBeCloseTo(uv.getY(top!), 7);
    }
    const before = uv.array.slice();
    const version = (uv as THREE.BufferAttribute).version;
    stage.setLook({ curtainOpen: 0, footlight: 2 });
    stage.update(1 / 60, 10);
    expect(uv.array).toEqual(before);
    expect((uv as THREE.BufferAttribute).version).toBe(version);
  });

  it('owns independent wood textures in each stage and disposes all three exactly once', () => {
    const first = makeStage();
    const second = makeStage();
    const firstMaterial = named(first.group, 'floor').material as THREE.MeshStandardMaterial;
    const secondMaterial = named(second.group, 'floor').material as THREE.MeshStandardMaterial;
    const firstSpies = [];
    const secondSpies = [];
    for (const slot of ['map', 'normalMap', 'roughnessMap'] as const) {
      const a = firstMaterial[slot] as THREE.DataTexture;
      const b = secondMaterial[slot] as THREE.DataTexture;
      expect(a === b).toBe(false);
      expect(a.image.data === b.image.data).toBe(false);
      firstSpies.push(vi.spyOn(a, 'dispose'));
      secondSpies.push(vi.spyOn(b, 'dispose'));
    }
    first.dispose();
    first.dispose();
    firstSpies.forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));
    secondSpies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
    second.dispose();
    secondSpies.forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));
  });

  it('shares one linear velvet map pair without replacing red colors, sheen or geometry batches', () => {
    const stage = makeStage();
    const main = named(stage.group, 'main-curtain-1').material as THREE.MeshPhysicalMaterial;
    const dark = named(stage.group, 'side-curtains-left').material as THREE.MeshPhysicalMaterial;
    expect(main.color.getHex()).toBe(0x7a1f2b);
    expect(main.roughness).toBe(0.92);
    expect(main.sheen).toBe(0.6);
    expect(main.sheenRoughness).toBe(0.7);
    expect(dark.color.getHex()).toBe(0x571520);
    expect(dark.roughness).toBe(0.95);
    expect(dark.sheen).toBe(0.4);
    expect(dark.sheenRoughness).toBe(0.8);
    for (const name of ['main-curtain--1', 'main-curtain-1', 'valance-cloth', 'valance-header',
      'side-curtains-left', 'side-curtains-right']) {
      const mesh = named(stage.group, name);
      const material = mesh.material as THREE.MeshPhysicalMaterial;
      expect(material).toBeInstanceOf(THREE.MeshPhysicalMaterial);
      expect(material === (name.startsWith('side-') ? dark : main)).toBe(true);
      expect(Array.isArray(mesh.material)).toBe(false);
      expect(material.map).toBeNull();
      expect(material.metalness).toBe(0);
      expect(material.transmission).toBe(0);
      expect(material.side).toBe(THREE.DoubleSide);
      expect(material.transparent).toBe(false);
      expect(mesh.castShadow).toBe(false);
      expect(mesh.receiveShadow).toBe(true);
      expect(mesh.frustumCulled).toBe(true);
      expect(material.normalMapType).toBe(THREE.TangentSpaceNormalMap);
      for (const slot of ['normalMap', 'roughnessMap'] as const) {
        const map = material[slot]!;
        expect(map === main[slot]).toBe(true);
        expect(map).toBeInstanceOf(THREE.DataTexture);
        expect(map.image.width).toBe(512);
        expect(map.image.height).toBe(512);
        expect(map.colorSpace).toBe(THREE.NoColorSpace);
        expect(map.repeat.toArray()).toEqual([1, 1]);
      }
    }
    expect(main.normalMap === main.roughnessMap).toBe(false);
    expect((named(stage.group, 'valance-trim').material as THREE.MeshStandardMaterial).normalMap).toBeNull();
  });

  it.each([-1, 1])('anchors main curtain %s UVs to closed fabric size throughout gathering', (side) => {
    const stage = makeStage();
    const mesh = named(stage.group, `main-curtain-${side}`);
    const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
    const before = uv.array.slice();
    const version = uv.version;
    expect(mesh.geometry.getAttribute('position').count).toBe(23 * 45);
    expect(mesh.geometry.index!.count / 3).toBe(22 * 44 * 2);
    for (let i = 0; i <= 22; i++) {
      for (let j = 0; j <= 44; j++) {
        const index = i * 45 + j;
        expect(uv.getX(index)).toBeCloseTo(j / 44 * CURTAIN_LAYOUT.closedWidth / 0.24, 5);
        expect(uv.getY(index)).toBeCloseTo((1 - i / 22) * (CURTAIN_LAYOUT.top - CURTAIN_LAYOUT.bottom) / 0.24, 5);
      }
    }
    for (const open of [0, 0.25, 0.5, 0.75, 1]) {
      stage.setCurtain(open);
      stage.update(1 / 60, open);
      expect(uv.array.every((value, index) => value === before[index])).toBe(true);
      expect(uv.version).toBe(version);
      expectValidBounds(mesh);
    }
  });

  it.each(['side-curtains-left', 'side-curtains-right', 'valance-cloth'])(
    'maps static %s cloth in final world dimensions, including merged sections', (name) => {
      const stage = makeStage();
      const mesh = named(stage.group, name);
      stage.group.updateMatrixWorld(true);
      const positions = mesh.geometry.getAttribute('position');
      const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < positions.count; i++) {
        const p = new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
        expect(uv.getX(i)).toBeCloseTo(p.x / 0.24, 5);
        expect(uv.getY(i)).toBeCloseTo(p.y / 0.24, 5);
      }
      const before = uv.array.slice();
      const version = uv.version;
      stage.setCurtain(0);
      stage.update(1 / 60, 3);
      expect(uv.array.every((value, index) => value === before[index])).toBe(true);
      expect(uv.version).toBe(version);
    },
  );

  it('maps all six header faces without collapsed UVs or stretched weave', () => {
    const stage = makeStage();
    const mesh = named(stage.group, 'valance-header');
    stage.group.updateMatrixWorld(true);
    const positions = mesh.geometry.getAttribute('position');
    const normals = mesh.geometry.getAttribute('normal');
    const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < positions.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
      expect(uv.getX(i)).toBeCloseTo((normals.getX(i) !== 0 ? p.z : p.x) / 0.24, 5);
      expect(uv.getY(i)).toBeCloseTo((normals.getY(i) !== 0 ? p.z : p.y) / 0.24, 5);
    }
    const index = mesh.geometry.index!;
    expect(index.count / 3).toBe(12);
    for (let i = 0; i < index.count; i += 3) {
      const a = new THREE.Vector2().fromBufferAttribute(uv, index.getX(i));
      const b = new THREE.Vector2().fromBufferAttribute(uv, index.getX(i + 1)).sub(a);
      const c = new THREE.Vector2().fromBufferAttribute(uv, index.getX(i + 2)).sub(a);
      expect(Math.abs(b.cross(c))).toBeGreaterThan(0);
    }
  });

  it('does not share velvet pixel buffers between stages or dispose them through another instance', () => {
    const first = makeStage();
    const second = makeStage();
    const a = named(first.group, 'main-curtain-1').material as THREE.MeshPhysicalMaterial;
    const b = named(second.group, 'main-curtain-1').material as THREE.MeshPhysicalMaterial;
    for (const slot of ['normalMap', 'roughnessMap'] as const) {
      expect(a[slot] === b[slot]).toBe(false);
      expect(a[slot]!.image.data === b[slot]!.image.data).toBe(false);
    }
    const firstSpies = [vi.spyOn(a.normalMap!, 'dispose'), vi.spyOn(a.roughnessMap!, 'dispose')];
    const secondSpies = [vi.spyOn(b.normalMap!, 'dispose'), vi.spyOn(b.roughnessMap!, 'dispose')];
    first.dispose();
    first.dispose();
    firstSpies.forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));
    secondSpies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
    second.dispose();
    secondSpies.forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));
  });

  it.each([0, 0.5, 1])('keeps main-curtain endpoints and culling bounds valid at openness %s', (open) => {
    const stage = makeStage();
    stage.setCurtain(open);
    const width = THREE.MathUtils.lerp(CURTAIN_LAYOUT.closedWidth, CURTAIN_LAYOUT.openWidth, open);
    const center = THREE.MathUtils.lerp(CURTAIN_LAYOUT.closedCenter, CURTAIN_LAYOUT.openCenter, open);
    for (const side of [-1, 1]) {
      const curtain = named(stage.group, `main-curtain-${side}`);
      expectValidBounds(curtain);
      const box = bounds(curtain);
      expect(box.min.x).toBeCloseTo(side * center - width / 2, 5);
      expect(box.max.x).toBeCloseTo(side * center + width / 2, 5);
      expect(box.min.y).toBeCloseTo(CURTAIN_LAYOUT.bottom, 6);
      expect(box.max.y).toBeCloseTo(CURTAIN_LAYOUT.top, 6);
      expect(box.min.z).toBeGreaterThanOrEqual(CURTAIN_LAYOUT.z - CURTAIN_LAYOUT.depth / 2 - 1e-6);
      expect(box.max.z).toBeLessThanOrEqual(CURTAIN_LAYOUT.z + CURTAIN_LAYOUT.depth / 2 + 1e-6);
    }
  });

  it('closes the central seam in both x and z at every cloth row', () => {
    const stage = makeStage();
    stage.setCurtain(0);
    const seams: Array<Map<number, THREE.Vector3>> = [];
    for (const side of [-1, 1]) {
      const geometry = named(stage.group, `main-curtain-${side}`).geometry;
      const uv = geometry.getAttribute('uv');
      const position = geometry.getAttribute('position');
      const seam = new Map<number, THREE.Vector3>();
      const seamU = side < 0 ? Math.max(...Array.from({ length: uv.count }, (_, i) => uv.getX(i))) : 0;
      for (let i = 0; i < uv.count; i++) {
        if (uv.getX(i) !== seamU) continue;
        const point = new THREE.Vector3().fromBufferAttribute(position, i);
        expect(point.x).toBeCloseTo(0, 7);
        seam.set(uv.getY(i), point);
      }
      expect(seam.size).toBeGreaterThan(2);
      seams.push(seam);
    }
    expect(seams[0].size).toBe(seams[1].size);
    for (const [row, point] of seams[0]) expectVector(point, seams[1].get(row)!);
  });

  it('batches six static lower-detail side curtains by side without changing their layout bounds', () => {
    const stage = makeStage();
    const main = named(stage.group, 'main-curtain-1');
    const sides = ['side-curtains-left', 'side-curtains-right'].map((name) => named(stage.group, name));
    expect(stage.group.children.filter((o) => /^side-curtains-/.test(o.name))).toEqual(sides);
    expect(sides[0].material).toBe(sides[1].material);
    sides.forEach((side, index) => {
      expectValidBounds(side);
      expect(Array.isArray(side.material)).toBe(false);
      expect(side.castShadow).toBe(false);
      expect(side.receiveShadow).toBe(true);
      const layouts = SIDE_CURTAINS.filter((layout) => Math.sign(layout.center[0]) === (index ? 1 : -1));
      expect(layouts).toHaveLength(3);
      expect(side.geometry.groups).toHaveLength(3);
      layouts.forEach((layout, part) => {
        const box = partBounds(side, part);
        expectVector(box.getCenter(new THREE.Vector3()), new THREE.Vector3(...layout.center));
        expectVector(box.getSize(new THREE.Vector3()), new THREE.Vector3(...layout.size));
        expect(side.geometry.groups[part].count).toBeLessThan(main.geometry.index!.count);
      });
      const position = side.geometry.getAttribute('position') as THREE.BufferAttribute;
      expect(position.usage).toBe(THREE.StaticDrawUsage);
      const before = { version: position.version, data: Array.from(position.array) };
      stage.setCurtain(0);
      stage.setLook({ footlight: 0.4 });
      stage.update(1 / 60, 2);
      expect(position.version).toBe(before.version);
      expect(Array.from(position.array)).toEqual(before.data);
    });
    expect(bounds(sides[0]).max.x).toBeLessThan(0);
    expect(bounds(sides[1]).min.x).toBeGreaterThan(0);
  });

  it('places the bounded five-swag valance in front of the main curtain and seals its top', () => {
    const stage = makeStage();
    const swags = named<THREE.Group>(stage.group, 'valance-swags');
    expect(swags.children).toHaveLength(2);
    for (const name of ['valance-cloth', 'valance-trim']) {
      const mesh = named(swags, name);
      expect(mesh.children).toHaveLength(0);
      expect(Array.isArray(mesh.material)).toBe(false);
      expect(mesh.geometry.groups).toHaveLength(5);
      expectValidBounds(mesh);
    }
    const cloth = named(swags, 'valance-cloth');
    const span = 7.4 * WU_PER_U / 5;
    for (let i = 0; i < 5; i++) {
      const part = partBounds(cloth, i);
      expect(part.min.x).toBeCloseTo(swags.position.x + (-2.5 + i) * span * swags.scale.x, 5);
      expect(part.max.x).toBeCloseTo(swags.position.x + (-1.5 + i) * span * swags.scale.x, 5);
      expect(part.getSize(new THREE.Vector3()).y).toBeGreaterThan(0);
    }
    expectLayout(swags, [0, 5.3 * WU_PER_U, 1.3 * WU_PER_U], [7.4 * WU_PER_U, 0.4 * WU_PER_U, 0.2 * WU_PER_U]);
    const valance = bounds(named(stage.group, 'valance'));
    const header = bounds(named(stage.group, 'valance-header'));
    expect(header.max.y).toBeCloseTo(9, 6);
    expect(header.min.y).toBeLessThanOrEqual(swags.position.y + 1e-6);
    expect(valance.min.z).toBeGreaterThanOrEqual(1.2 * WU_PER_U - 1e-6);
    for (const open of [0, 0.5, 1]) {
      stage.setCurtain(open);
      for (const side of [-1, 1]) {
        expect(bounds(named(stage.group, `main-curtain-${side}`)).max.z).toBeLessThan(valance.min.z);
      }
    }
  });

  it.each([false, true])('keeps 16 static footlight instances in two separately culled banks (halos: %s)', (withHalos) => {
    if (withHalos) stubCanvasDocument();
    else vi.stubGlobal('document', undefined);
    const stage = makeStage();
    stage.group.updateMatrixWorld(true);
    const banks = ['footlights-left', 'footlights-right'].map((name) => named<THREE.Group>(stage.group, name));
    expect(stage.group.children.filter((o) => /^footlights-/.test(o.name))).toEqual(banks);
    expect(stage.group.children.filter((o) => /^footlight-\d+$/.test(o.name))).toHaveLength(0);
    const parts = [
      { name: 'footlight-housing', y: 0.03, scale: 1 },
      { name: 'footlight-lens', y: 0.075, scale: 1 },
      ...(withHalos ? [{ name: 'footlight-halo', y: 0.08, scale: 0.42 }] : []),
    ];
    const instances: THREE.InstancedMesh[] = [];
    banks.forEach((bank, bankIndex) => {
      expect(bank).toBeInstanceOf(THREE.Group);
      expect(bank.children).toHaveLength(parts.length);
      expect(bank.position.z).toBe(1.5 * WU_PER_U);
      bank.traverse((object) => expect(object.castShadow).toBe(false));
      for (const part of parts) {
        const mesh = named<THREE.InstancedMesh>(bank, part.name);
        const shared = named<THREE.InstancedMesh>(banks[0], part.name);
        expect(mesh).toBeInstanceOf(THREE.InstancedMesh);
        expect(mesh.count).toBe(8);
        expect(mesh.geometry).toBe(shared.geometry);
        expect(mesh.material).toBe(shared.material);
        expect(mesh.instanceMatrix.usage).toBe(THREE.StaticDrawUsage);
        expectValidInstanceBounds(mesh);
        for (let i = 0; i < mesh.count; i++) {
          const instance = new THREE.Matrix4();
          mesh.getMatrixAt(i, instance);
          expect(instance.elements[13]).toBeCloseTo(part.y, 7);
          expect(instance.elements[14]).toBe(0);
          const world = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, instance);
          const expected = new THREE.Matrix4().makeScale(part.scale, part.scale, part.scale).setPosition(
            THREE.MathUtils.lerp(-3.4 * WU_PER_U, 3.4 * WU_PER_U, (bankIndex * 8 + i) / 15),
            part.y, 1.5 * WU_PER_U,
          );
          // Instance matrices use Float32 storage, unlike the original group transforms.
          world.elements.forEach((value, index) => expect(Math.abs(value - expected.elements[index])).toBeLessThanOrEqual(1e-5));
        }
        instances.push(mesh);
      }
    });
    const housing = named<THREE.InstancedMesh>(banks[0], 'footlight-housing').geometry;
    const lens = named<THREE.InstancedMesh>(banks[0], 'footlight-lens').geometry;
    expect(housing).toBeInstanceOf(THREE.CylinderGeometry);
    expect((housing as THREE.CylinderGeometry).parameters).toMatchObject({ radiusTop: 0.05, radiusBottom: 0.062, height: 0.06, radialSegments: 12 });
    expect(lens).toBeInstanceOf(THREE.SphereGeometry);
    expect((lens as THREE.SphereGeometry).parameters).toMatchObject({ radius: 0.038, widthSegments: 12, heightSegments: 10 });
    for (const part of parts) {
      const [left, right] = banks.map((bank) => named<THREE.InstancedMesh>(bank, part.name));
      expect(left.instanceMatrix).not.toBe(right.instanceMatrix);
      expect(left.instanceMatrix.array).not.toBe(right.instanceMatrix.array);
      expect(left.boundingBox).not.toBe(right.boundingBox);
      expect(left.boundingSphere).not.toBe(right.boundingSphere);
      const leftBox = left.boundingBox!.clone().applyMatrix4(left.matrixWorld);
      const rightBox = right.boundingBox!.clone().applyMatrix4(right.matrixWorld);
      expect(leftBox.max.x).toBeLessThan(0);
      expect(rightBox.min.x).toBeGreaterThan(0);
      expect(leftBox.intersectsBox(rightBox)).toBe(false);
      const leftSphere = left.boundingSphere!.clone().applyMatrix4(left.matrixWorld);
      const rightSphere = right.boundingSphere!.clone().applyMatrix4(right.matrixWorld);
      expect(leftSphere.intersectsSphere(rightSphere)).toBe(false);
    }
    const snapshots = instances.map((mesh) => ({
      attribute: mesh.instanceMatrix, array: mesh.instanceMatrix.array,
      version: mesh.instanceMatrix.version, values: Array.from(mesh.instanceMatrix.array),
    }));
    for (const footlight of [0, 0.4, 1.5]) {
      stage.setLook({ footlight, curtainOpen: 0.5, spotIntensity: 80, godRay: 0.1, dust: 1 });
      stage.update(1 / 60, footlight + 2);
      instances.forEach((mesh, i) => {
        expect(mesh.instanceMatrix).toBe(snapshots[i].attribute);
        expect(mesh.instanceMatrix.array).toBe(snapshots[i].array);
        expect(mesh.instanceMatrix.version).toBe(snapshots[i].version);
        expect(Array.from(mesh.instanceMatrix.array)).toEqual(snapshots[i].values);
        expect(mesh.frustumCulled).toBe(true);
        expect(mesh.castShadow).toBe(false);
      });
    }
  });

  it.each([0, 0.4, 1.5])('sets shared additive billboard halo opacity to half the footlight level %s', (footlight) => {
    stubCanvasDocument();
    const stage = makeStage();
    stage.setLook({ footlight });
    stage.update(1 / 60, 2.5);
    const halos = ['footlights-left', 'footlights-right'].map((name) =>
      named<THREE.InstancedMesh>(named(stage.group, name), 'footlight-halo'));
    expect(halos[0].geometry).toBe(halos[1].geometry);
    expect(halos[0].material).toBe(halos[1].material);
    for (const halo of halos) {
      expect(halo.geometry).toBeInstanceOf(THREE.PlaneGeometry);
      expect((halo.geometry as THREE.PlaneGeometry).parameters).toMatchObject({ width: 1, height: 1 });
      expect(halo.material).toBeInstanceOf(THREE.ShaderMaterial);
      const material = halo.material as THREE.ShaderMaterial;
      expect(material.uniforms.opacity.value).toBeCloseTo(0.5 * footlight, 7);
      expect(material.uniforms.map.value).toBeInstanceOf(THREE.Texture);
      expect(material.fragmentShader).toBe(THREE.ShaderLib.sprite.fragmentShader);
      expect(material.transparent).toBe(true);
      expect(material.blending).toBe(THREE.AdditiveBlending);
      expect(material.depthWrite).toBe(false);
      expect(material.fog).toBe(true);
    }
  });

  it('contains all four halo billboard corners in each bank bounds for multiple camera directions', () => {
    stubCanvasDocument();
    const stage = makeStage();
    stage.group.updateMatrixWorld(true);
    const cameraOrientations = [
      new THREE.Euler(0, 0, 0),
      new THREE.Euler(0, Math.PI / 2, 0),
      new THREE.Euler(Math.PI / 2, 0, 0),
      new THREE.Euler(0, Math.PI, 0),
      new THREE.Euler(0, 0, Math.PI / 4),
      new THREE.Euler(0.7, -1.1, 0.4),
      new THREE.Euler(-0.8, 2.2, -0.6),
    ].map((euler) => new THREE.Quaternion().setFromEuler(euler));
    // Align a diagonal corner with each axis to exercise the full spherical padding.
    for (const axis of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]) {
      cameraOrientations.push(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 1, 0).normalize(), axis));
    }
    for (const name of ['footlights-left', 'footlights-right']) {
      const bank = named<THREE.Group>(stage.group, name);
      const halo = named<THREE.InstancedMesh>(bank, 'footlight-halo');
      expectValidInstanceBounds(halo);
      expect(halo.matrix.equals(new THREE.Matrix4())).toBe(true); // Mesh bounds are bank-local.
      const centers = new THREE.Box3();
      const expectedSphere = new THREE.Sphere();
      for (let i = 0; i < halo.count; i++) {
        const instance = new THREE.Matrix4();
        halo.getMatrixAt(i, instance);
        const center = new THREE.Vector3().setFromMatrixPosition(instance);
        centers.expandByPoint(center);
        expectedSphere.union(halo.geometry.boundingSphere!.clone().applyMatrix4(instance));
        const worldCenter = center.clone().applyMatrix4(bank.matrixWorld);
        for (const orientation of cameraOrientations) {
          for (const x of [-0.5, 0.5]) {
            for (const y of [-0.5, 0.5]) {
              // Independently reconstruct the camera-facing quad, not the flat source plane bounds.
              const corner = new THREE.Vector3(x, y, 0).multiplyScalar(0.42).applyQuaternion(orientation).add(worldCenter);
              bank.worldToLocal(corner);
              expect(halo.boundingBox!.distanceToPoint(corner)).toBeLessThanOrEqual(1e-5);
              expect(corner.distanceTo(halo.boundingSphere!.center)).toBeLessThanOrEqual(halo.boundingSphere!.radius + 1e-5);
            }
          }
        }
      }
      const expectedBox = centers.expandByScalar(0.42 / Math.sqrt(2));
      expectVector(halo.boundingBox!.min, expectedBox.min);
      expectVector(halo.boundingBox!.max, expectedBox.max);
      expectVector(halo.boundingSphere!.center, expectedSphere.center);
      expect(halo.boundingSphere!.radius).toBeCloseTo(expectedSphere.radius, 5);
    }
  });

  it('adds only two shared point lights and one spotlight, preserving look/shadow controls', () => {
    const stage = makeStage();
    const lights: THREE.Light[] = [];
    stage.group.traverse((object) => { if (object instanceof THREE.Light) lights.push(object); });
    expect(lights).toHaveLength(3);
    expect(lights.filter((light) => light instanceof THREE.PointLight)).toHaveLength(2);
    expect(lights.filter((light) => light instanceof THREE.SpotLight)).toEqual([stage.spot]);
    stage.spot.castShadow = false;
    stage.spot.shadow.bias = -0.004;
    stage.setLook({ curtainOpen: 0.5, spotIntensity: 80, godRay: 0.1, dust: 1, footlight: 1.5 });
    expect(stage.look.curtainOpen).toBe(0.5);
    expect(stage.spot.intensity).toBe(80);
    expect(named<THREE.PointLight>(stage.group, 'footlight-fill-left').intensity).toBe(6);
    const lens = named<THREE.InstancedMesh>(named(stage.group, 'footlights-left'), 'footlight-lens');
    expect((lens.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeCloseTo(3.3);
    stage.update(1 / 60, 2.5);
    expect(stage.spot.intensity).toBeGreaterThan(75);
    expect(stage.spot.castShadow).toBe(false);
    expect(stage.spot.shadow.bias).toBe(-0.004);
    stage.setLook({ spotIntensity: 0 });
    for (const name of ['god-ray', 'spot-footprint', 'spot-dust']) expect(named(stage.group, name).visible).toBe(false);
    stage.setLook({ spotIntensity: 70, godRay: 0, dust: 0 });
    expect(named(stage.group, 'spot-footprint').visible).toBe(true);
    expect(named(stage.group, 'god-ray').visible).toBe(false);
    expect(named(stage.group, 'spot-dust').visible).toBe(false);
  });

  it('draws the additive depth-write-free cone in one double-sided pass', () => {
    const stage = makeStage();
    const material = named(stage.group, 'god-ray').material as THREE.MeshBasicMaterial;
    expect(material.side).toBe(THREE.DoubleSide);
    expect(material.blending).toBe(THREE.AdditiveBlending);
    expect(material.depthWrite).toBe(false);
    expect(material.forceSinglePass).toBe(true);
  });

  it('matches the real floor-clipped cone/ellipse and keeps moving dust inside it', () => {
    const stage = makeStage();
    expectSpotGeometry(stage);
    stage.spot.position.set(1.2, 6.1, 3.4);
    stage.update(1 / 60, 1.5);
    expectSpotGeometry(stage);
    stage.spot.target.position.set(-0.8, 0.4, -1.1);
    stage.update(1 / 60, 2.5);
    expectSpotGeometry(stage);
    stage.spot.angle = 0.29;
    stage.update(1 / 60, 90);
    expectSpotGeometry(stage);
    stage.spot.target.position.set(stage.spot.position.x, 0, stage.spot.position.z);
    stage.update(1 / 60, -20);
    expectSpotGeometry(stage);
  });

  it('tracks the full design envelope and limits the footprint shader to the physical floor', () => {
    const stage = makeStage();
    const footprint = named(stage.group, 'spot-footprint');
    const material = footprint.material as THREE.ShaderMaterial;
    const limits = material.uniforms.floorBounds.value as THREE.Vector4;
    [-6.9789, 6.9789, -6, 2.5].forEach((value, index) => expect(limits.getComponent(index)).toBeCloseTo(value, 10));
    for (const x of [-1.8, 0, 1.8]) {
      for (const y of [0.05, 1.25]) {
        stage.spot.target.position.set(x, y + 0.9, 0);
        stage.update(1 / 60, 3);
        expect(footprint.visible).toBe(true);
        expectSpotGeometry(stage);
      }
    }
  });

  it('reuses the cone buffer and only rebuilds it when light geometry changes', () => {
    const stage = makeStage();
    const geometry = named(stage.group, 'god-ray').geometry;
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const array = position.array;
    const sphere = geometry.boundingSphere;
    const before = position.version;
    stage.update(1 / 60, 1);
    stage.setLook({ godRay: 0.02, spotIntensity: 20 });
    stage.update(1 / 60, 2);
    expect(position.version).toBe(before);
    stage.spot.position.x += 0.5;
    stage.update(0, 2); // Geometry also refreshes during a paused inspection.
    expect(position.version).toBe(before + 1);
    expect(geometry.getAttribute('position')).toBe(position);
    expect(position.array).toBe(array);
    expect(geometry.boundingSphere).toBe(sphere);
    stage.update(1 / 60, NaN);
    expectSpotGeometry(stage);
  });

  it.each(['horizontal', 'upward', 'below-floor', 'coincident', 'wide', 'zero-angle', 'nan', 'infinite'])(
    'hides invalid %s light geometry and recovers without stale visibility', (invalid) => {
      const stage = makeStage();
      if (invalid === 'horizontal') stage.spot.target.position.y = stage.spot.position.y;
      if (invalid === 'upward') stage.spot.target.position.y = 8;
      if (invalid === 'below-floor') stage.spot.position.y = -1;
      if (invalid === 'coincident') stage.spot.target.position.copy(stage.spot.position);
      if (invalid === 'wide') stage.spot.angle = Math.PI / 2;
      if (invalid === 'zero-angle') stage.spot.angle = 0;
      if (invalid === 'nan') stage.spot.angle = NaN;
      if (invalid === 'infinite') stage.spot.target.position.x = Infinity;
      stage.update(1 / 60, 2);
      stage.setLook({ dust: 1, godRay: 0.1 });
      for (const name of ['god-ray', 'spot-footprint', 'spot-dust']) expect(named(stage.group, name).visible).toBe(false);
      expectValidBounds(named(stage.group, 'god-ray'));
      expectValidBounds(named<THREE.Points>(stage.group, 'spot-dust'));
      stage.spot.position.set(0, 4.5, 2.9);
      stage.spot.target.position.set(0, 0.9, 0);
      stage.spot.angle = 0.36;
      stage.update(1 / 60, 3);
      for (const name of ['god-ray', 'spot-footprint', 'spot-dust']) expect(named(stage.group, name).visible).toBe(true);
      expectSpotGeometry(stage);
    },
  );

  it('disposes each owned instance mesh/geometry/material/texture and light shadow once, including shared halos', () => {
    stubCanvasDocument();
    const stage = makeStage();
    const firstHalo = named<THREE.InstancedMesh>(named(stage.group, 'footlights-left'), 'footlight-halo');
    const secondHalo = named<THREE.InstancedMesh>(named(stage.group, 'footlights-right'), 'footlight-halo');
    expect(secondHalo.geometry).toBe(firstHalo.geometry);
    expect(secondHalo.material).toBe(firstHalo.material);
    const resources = new Set<{ dispose(): void }>();
    const textures = new Set<THREE.Texture>();
    const instances = new Set<THREE.InstancedMesh>();
    stage.group.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) {
        instances.add(object);
        resources.add(object);
      }
      const renderable = object as THREE.Mesh;
      if (renderable.geometry) resources.add(renderable.geometry);
      const materials = Array.isArray(renderable.material) ? renderable.material : [renderable.material];
      for (const material of materials) {
        if (!material) continue;
        resources.add(material);
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) textures.add(value);
        }
        if (material instanceof THREE.ShaderMaterial) {
          for (const uniform of Object.values(material.uniforms)) {
            if (uniform.value instanceof THREE.Texture) textures.add(uniform.value);
          }
        }
      }
      if (object instanceof THREE.PointLight || object instanceof THREE.SpotLight) {
        resources.add(object);
        resources.add(object.shadow);
      }
    });
    expect(instances.size).toBe(6); // Housing, lens and halo in each bank.
    expect(instances.has(firstHalo)).toBe(true);
    expect(instances.has(secondHalo)).toBe(true);
    expect(textures.size).toBe(7);
    let textureBytes = 0;
    for (const texture of textures) {
      let width = texture.image.width;
      let height = texture.image.height;
      for (;;) {
        textureBytes += width * height * 4;
        if (!texture.generateMipmaps || (width === 1 && height === 1)) break;
        width = Math.max(1, Math.floor(width / 2));
        height = Math.max(1, Math.floor(height / 2));
      }
    }
    expect(textureBytes).toBeLessThanOrEqual(64 * 1024 * 1024);
    expect(textures.has((firstHalo.material as THREE.ShaderMaterial).uniforms.map.value)).toBe(true);
    textures.forEach((texture) => resources.add(texture));
    const spies = new Map([...resources].map((resource) => [resource, vi.spyOn(resource, 'dispose')]));
    stage.dispose();
    stage.dispose();
    for (const instance of instances) expect(spies.get(instance)).toHaveBeenCalledTimes(1);
    for (const spy of spies.values()) expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('TheaterStage M1-C curtain shapes', () => {
  const openings = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];

  function expectClothNormals(geometry: THREE.BufferGeometry, swag = false): void {
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    expect(Array.from(normal.array).every(Number.isFinite)).toBe(true);
    const index = geometry.index!;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (let i = 0; i < index.count; i += 3) {
      const vertices = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      a.fromBufferAttribute(position, vertices[0]);
      b.fromBufferAttribute(position, vertices[1]).sub(a);
      c.fromBufferAttribute(position, vertices[2]).sub(a);
      const face = b.cross(c);
      expect(face.toArray().every(Number.isFinite)).toBe(true);
      if (face.lengthSq() < 1e-16) {
        // Only the swag's pinched attachment columns may collapse a triangle.
        expect(swag && [0, 26].some((column) =>
          vertices.filter((vertex) => vertex % 27 === column).length >= 2)).toBe(true);
        continue;
      }
      expect(face.z).toBeGreaterThan(0);
      expect(face.normalize().toArray().every(Number.isFinite)).toBe(true);
    }
  }

  it('gathers a narrow open waist inside the linear envelope while preserving hems and reflection', () => {
    const stage = makeStage();
    const left = named(stage.group, 'main-curtain--1').geometry.getAttribute('position');
    const right = named(stage.group, 'main-curtain-1').geometry.getAttribute('position');
    for (const open of openings) {
      stage.setCurtain(open);
      const width = THREE.MathUtils.lerp(CURTAIN_LAYOUT.closedWidth, CURTAIN_LAYOUT.openWidth, open);
      const center = THREE.MathUtils.lerp(CURTAIN_LAYOUT.closedCenter, CURTAIN_LAYOUT.openCenter, open);
      for (const [side, position] of [[-1, left], [1, right]] as const) {
        for (let row = 0; row <= 22; row++) {
          const outer = row * 45 + (side < 0 ? 0 : 44);
          expect(side * position.getX(outer)).toBeCloseTo(center + width / 2, 5);
          for (let column = 0; column <= 44; column++) {
            const i = row * 45 + column;
            const inward = (side < 0 ? column : 44 - column) / 44;
            // Compare to the old straight panel, not to the new waist equation.
            expect(side * position.getX(i)).toBeGreaterThanOrEqual(center + width / 2 - inward * width - 1e-6);
            expect(side * position.getX(i)).toBeLessThanOrEqual(center + width / 2 + 1e-6);
          }
        }
        for (const row of [0, 22]) {
          expect(position.getX(row * 45 + 44) - position.getX(row * 45)).toBeCloseTo(width, 5);
        }
        for (let column = 0; column <= 44; column++) {
          expect(position.getY(column)).toBeCloseTo(CURTAIN_LAYOUT.top, 6);
          const hemY = position.getY(22 * 45 + column);
          expect(hemY).toBeGreaterThanOrEqual(CURTAIN_LAYOUT.bottom - 1e-6);
          expect(hemY).toBeLessThanOrEqual(CURTAIN_LAYOUT.bottom + 0.1 * open + 1e-6);
        }
        if (open === 1) {
          const waistRow = 14; // u ~= 0.64, below the midpoint rather than a triangular pullback.
          const waistWidth = position.getX(waistRow * 45 + 44) - position.getX(waistRow * 45);
          expect(waistWidth / width).toBeGreaterThan(0.37);
          expect(waistWidth / width).toBeLessThan(0.40);
          const inner = waistRow * 45 + (side < 0 ? 44 : 0);
          const retreat = side * position.getX(inner) - (center - width / 2);
          expect(retreat).toBeGreaterThan(0.95);
          expect(retreat).toBeLessThan(1.05);
          expect(position.getY(22 * 45 + 22) - CURTAIN_LAYOUT.bottom).toBeGreaterThan(0.09);
        }
      }
      for (let row = 0; row <= 22; row++) {
        for (let column = 0; column <= 44; column++) {
          const a = row * 45 + column;
          const b = row * 45 + 44 - column;
          expect(left.getX(a)).toBeCloseTo(-right.getX(b), 6);
          expect(left.getY(a)).toBeCloseTo(right.getY(b), 6);
          expect(left.getZ(a)).toBeCloseTo(right.getZ(b), 6);
        }
      }
    }
  });

  it('keeps ordered main grids, finite triangle normals and nonflat bounded depth throughout opening', () => {
    const stage = makeStage();
    for (const open of openings) {
      stage.setCurtain(open);
      for (const side of [-1, 1]) {
        const geometry = named(stage.group, `main-curtain-${side}`).geometry;
        const position = geometry.getAttribute('position');
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (let row = 0; row <= 22; row++) {
          for (let column = 0; column <= 44; column++) {
            const i = row * 45 + column;
            if (column < 44) expect(position.getX(i + 1)).toBeGreaterThan(position.getX(i));
            if (row < 22) expect(position.getY(i + 45)).toBeLessThan(position.getY(i));
            expect(position.getY(i)).toBeGreaterThanOrEqual(CURTAIN_LAYOUT.bottom - 1e-6);
            expect(position.getY(i)).toBeLessThanOrEqual(CURTAIN_LAYOUT.top + 1e-6);
            minZ = Math.min(minZ, position.getZ(i));
            maxZ = Math.max(maxZ, position.getZ(i));
          }
        }
        expect(minZ).toBeGreaterThanOrEqual(CURTAIN_LAYOUT.z - CURTAIN_LAYOUT.depth / 2 - 1e-6);
        expect(maxZ).toBeLessThanOrEqual(CURTAIN_LAYOUT.z + CURTAIN_LAYOUT.depth / 2 + 1e-6);
        expect(maxZ - minZ).toBeGreaterThan(CURTAIN_LAYOUT.depth * 0.2);
        expectClothNormals(geometry);
      }
    }
  });

  it('leaves all six side panels straight across rows rather than applying the main waist or hem lift', () => {
    const stage = makeStage();
    for (const name of ['side-curtains-left', 'side-curtains-right']) {
      const geometry = named(stage.group, name).geometry;
      const position = geometry.getAttribute('position');
      expect(position.count).toBe(3 * 9 * 19);
      for (let panel = 0; panel < 3; panel++) {
        const base = panel * 9 * 19;
        for (let row = 0; row <= 8; row++) {
          for (let column = 0; column <= 18; column++) {
            const i = base + row * 19 + column;
            expect(position.getX(i)).toBe(position.getX(base + column));
            expect(position.getY(i)).toBe(position.getY(base + row * 19));
          }
        }
      }
      expectClothNormals(geometry);
    }
  });

  it('gives each swag three broad arc-following depth ridges on an ordered, finite cloth grid', () => {
    const cloth = named(makeStage().group, 'valance-cloth').geometry;
    const position = cloth.getAttribute('position');
    expect(position.count).toBe(5 * 17 * 27);
    for (let panel = 0; panel < 5; panel++) {
      const base = panel * 17 * 27;
      let centerPeaks: number[] = [];
      for (const column of [13, 6, 20]) {
        const z = Array.from({ length: 17 }, (_, row) => position.getZ(base + row * 27 + column));
        const peaks: number[] = [];
        const troughs: number[] = [];
        for (let row = 1; row < 16; row++) {
          if (z[row] > z[row - 1] && z[row] > z[row + 1]) peaks.push(row);
          if (z[row] < z[row - 1] && z[row] < z[row + 1]) troughs.push(row);
        }
        expect(peaks).toHaveLength(3);
        expect(troughs).toHaveLength(3);
        peaks.forEach((row, i) => {
          expect(z[row] - z[troughs[i]]).toBeGreaterThan(0.025);
          if (i > 0) {
            expect(row - peaks[i - 1]).toBeGreaterThanOrEqual(4);
            expect(row - peaks[i - 1]).toBeLessThanOrEqual(6);
          }
        });
        if (column === 13) centerPeaks = peaks;
        else {
          expect(peaks).toEqual(centerPeaks);
          for (const row of peaks) {
            expect(position.getY(base + row * 27 + 13)).toBeLessThan(position.getY(base + row * 27 + column));
          }
        }
      }
      for (let row = 0; row <= 16; row++) {
        for (let column = 0; column <= 26; column++) {
          const i = base + row * 27 + column;
          if (column < 26) expect(position.getX(i + 1)).toBeGreaterThan(position.getX(i));
          if (row < 16 && column > 0 && column < 26) {
            expect(position.getY(i + 27)).toBeLessThan(position.getY(i));
          }
        }
      }
    }
    expectClothNormals(cloth, true);
  });

  it('preserves the original swag hem depth and keeps every trim tube ring centered on that hem', () => {
    const stage = makeStage();
    const cloth = named(stage.group, 'valance-cloth').geometry.getAttribute('position');
    const trim = named(stage.group, 'valance-trim').geometry;
    const trimPosition = trim.getAttribute('position');
    for (let panel = 0; panel < 5; panel++) {
      const hem: THREE.Vector3[] = [];
      for (let column = 0; column <= 26; column++) {
        const point = new THREE.Vector3().fromBufferAttribute(cloth, panel * 17 * 27 + 16 * 27 + column);
        // Source coordinates precede the unchanged common cloth/trim bounds fit.
        expect(point.z).toBeCloseTo(0.02 * Math.sin(7 * Math.PI * column / 26), 7);
        hem.push(point);
      }
      const curve = new THREE.CatmullRomCurve3(hem);
      const range = trim.groups[panel];
      const base = Math.min(...Array.from({ length: range.count }, (_, i) => trim.index!.getX(range.start + i)));
      for (let ring = 0; ring <= 40; ring++) {
        const center = new THREE.Vector3();
        for (let vertex = 0; vertex < 6; vertex++) {
          center.add(new THREE.Vector3().fromBufferAttribute(trimPosition, base + ring * 7 + vertex));
        }
        // Six unique radial vertices; the seventh duplicates the tube UV seam.
        center.divideScalar(6);
        expect(center.distanceTo(curve.getPointAt(ring / 40))).toBeLessThan(1e-5);
      }
    }
  });

  it('uses only seven curtain meshes and three shared materials within the 14k triangle budget', () => {
    const stage = makeStage();
    const names = ['main-curtain--1', 'main-curtain-1', 'side-curtains-left', 'side-curtains-right',
      'valance-cloth', 'valance-trim', 'valance-header'];
    const meshes = names.map((name) => named(stage.group, name));
    const geometries = meshes.map((mesh) => mesh.geometry);
    const materials = meshes.map((mesh) => mesh.material);
    expect(new Set(materials).size).toBe(3);
    expect(materials.every((material) => !Array.isArray(material))).toBe(true);
    const triangles = geometries.reduce((sum, geometry) => sum + geometry.index!.count / 3, 0);
    expect(triangles).toBe(13452);
    expect(triangles).toBeLessThanOrEqual(14000);
    for (const open of openings) {
      stage.setCurtain(open);
      stage.update(1 / 60, open);
      const affected: THREE.Mesh[] = [];
      stage.group.traverse((object) => {
        if (object instanceof THREE.Mesh && (/curtain|valance/.test(object.name) || materials.includes(object.material))) {
          affected.push(object);
        }
      });
      expect(affected.map((mesh) => mesh.name).sort()).toEqual([...names].sort());
      names.forEach((name, i) => {
        const mesh = named(stage.group, name);
        expect(mesh).toBe(meshes[i]);
        expect(mesh.geometry).toBe(geometries[i]);
        expect(mesh.material).toBe(materials[i]);
      });
    }
  });
});
