import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMarionette } from '../puppet/createMarionette';
import { ControlBar } from '../secondary/ControlBar';
import { framePracticeCamera, frameStageCamera, gameCameraDistance, panoramaCameraDistance, type StageView } from './StageCamera';
import { blockBounds, STAGE_BLOCKS } from './StageLayout';

const ASPECTS = [
  { name: '16:9', aspect: 16 / 9 },
  { name: '1:1', aspect: 1 },
  { name: '9:16', aspect: 9 / 16 },
];
const ROOTS = [-1.8, 0, 1.8].flatMap((x) => [0.05, 1.25].map((y) => new THREE.Vector3(x, y, 0)));

function corners(box: THREE.Box3): THREE.Vector3[] {
  return [box.min.x, box.max.x].flatMap((x) =>
    [box.min.y, box.max.y].flatMap((y) =>
      [box.min.z, box.max.z].map((z) => new THREE.Vector3(x, y, z))));
}

function expectInFrame(point: THREE.Vector3, camera: THREE.PerspectiveCamera, label: string): void {
  const ndc = point.clone().project(camera);
  const context = `${label}: world=${point.toArray()} ndc=${ndc.toArray()}`;
  expect(ndc.toArray().every(Number.isFinite), context).toBe(true);
  // Only floating-point roundoff is allowed; a clipped corner must fail.
  expect(Math.abs(ndc.x), context).toBeLessThanOrEqual(1 + 1e-10);
  expect(Math.abs(ndc.y), context).toBeLessThanOrEqual(1 + 1e-10);
  expect(ndc.z, context).toBeGreaterThanOrEqual(-1);
  expect(ndc.z, context).toBeLessThanOrEqual(1);
}

function frustumOf(camera: THREE.PerspectiveCamera): THREE.Frustum {
  return new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  );
}

describe('StageCamera real puppet/control-bar framing', () => {
  let puppet: ReturnType<typeof createMarionette>;
  let bar: ControlBar;
  const scene = new THREE.Group();

  beforeAll(() => {
    puppet = createMarionette();
    bar = new ControlBar(puppet.root.position, { height: puppet.anchors.ring.y + 0.35, behind: -0.2 });
    // Skinned hands/scarf are scene siblings in main.ts, not children of puppet.root.
    scene.add(puppet.root, ...puppet.skinnedMeshes, bar.group);
  });

  afterAll(() => {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      geometries.add(object.geometry);
      (Array.isArray(object.material) ? object.material : [object.material]).forEach((material) => materials.add(material));
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    puppet.skinnedMeshes.forEach((mesh) => mesh.skeleton.dispose());
    scene.clear();
  });

  describe.each(ASPECTS)('$name', ({ aspect }) => {
    it.each<StageView>(['game', 'panorama'])('%s fits actual geometry at both heights and all three horizontal poses', (view) => {
      const camera = new THREE.PerspectiveCamera(65, aspect, 0.1, 100);
      const target = new THREE.Vector3(8, -3, 5);
      const distance = view === 'game' ? gameCameraDistance(aspect) : panoramaCameraDistance(aspect);
      for (const root of ROOTS) {
        puppet.root.position.copy(root);
        bar.reset(root);
        scene.updateMatrixWorld(true);
        // Precise vertex bounds also recompute skinning after root motion; no stale cached Box3.
        const puppetBounds = new THREE.Box3().setFromObject(puppet.root, true);
        puppet.skinnedMeshes.forEach((mesh) => puppetBounds.union(new THREE.Box3().setFromObject(mesh, true)));
        const barBounds = new THREE.Box3().setFromObject(bar.group, true);
        expect(puppetBounds.isEmpty()).toBe(false);
        expect(barBounds.isEmpty()).toBe(false);
        expect(puppetBounds.min.y).toBeCloseTo(root.y, 6);
        expect(puppetBounds.max.y).toBeCloseTo(root.y + 1.623, 6);
        expect(barBounds.max.y).toBeCloseTo(root.y + 1.998, 6);

        // Deliberately start from an orbit: framing must overwrite it, not just change distance.
        camera.position.set(4, 8, -2);
        camera.lookAt(-3, 2, 1);
        frameStageCamera(camera, target, view, root);
        expect(camera.position.z).toBe(distance); // Exact constant z across every root pose.
        expect(camera.fov).toBe(view === 'game' ? 40 : 50);
        expect(target.toArray()).toEqual(view === 'game' ? [root.x, root.y + 0.9, 0] : [0, 4, 0]);
        expect(camera.position.x).toBe(target.x);
        expect(camera.position.y).toBe(target.y);
        expect(camera.getWorldDirection(new THREE.Vector3()).distanceTo(new THREE.Vector3(0, 0, -1))).toBeLessThan(1e-12);
        expect(camera.quaternion.angleTo(new THREE.Quaternion())).toBe(0);

        for (const [label, bounds] of [['puppet', puppetBounds], ['control bar', barBounds]] as const) {
          for (const point of corners(bounds)) expectInFrame(point, camera, `${view} ${label} at root ${root.toArray()}`);
        }
        expectInFrame(puppet.bones.get('ringBone')!.getWorldPosition(new THREE.Vector3()), camera, 'head ring');
        // Both fixed world-space dodge endpoints, not merely the followed puppet, must remain visible.
        for (const x of [-1.8, 1.8]) {
          for (const y of [0.05, 1.25]) expectInFrame(new THREE.Vector3(x, y, 0), camera, `dodge endpoint from ${root.toArray()}`);
        }
      }
    });
  });
});

describe('StageCamera distances and panorama block coverage', () => {
  it.each(ASPECTS)('preserves the 8% worst-span game margin at $name with FOV 40', ({ aspect }) => {
    const distance = gameCameraDistance(aspect);
    expect(distance).toBeGreaterThanOrEqual(6);
    // Independent frustum half-width: the opposite endpoint is 3.6 wu from an extreme root.
    expect(distance * Math.tan(THREE.MathUtils.degToRad(20)) * aspect).toBeCloseTo(3.6 * 1.08, 10);
  });

  it('retains the six-unit minimum on very wide displays', () => {
    expect(gameCameraDistance(4)).toBe(6);
  });

  it.each(ASPECTS)('fits every panorama block corner, including foreground balconies/chandelier, at $name', ({ aspect }) => {
    const camera = new THREE.PerspectiveCamera(40, aspect, 0.1, 100);
    const target = new THREE.Vector3();
    frameStageCamera(camera, target, 'panorama', new THREE.Vector3(1.8, 1.25, 0));
    expect(camera.position.toArray()).toEqual([0, 4, panoramaCameraDistance(aspect)]);
    expect(camera.fov).toBe(50);
    expect(STAGE_BLOCKS.filter((block) => block.kind === 'balcony')).toHaveLength(6);
    expect(STAGE_BLOCKS.filter((block) => block.kind === 'chandelier')).toHaveLength(1);
    for (const block of STAGE_BLOCKS) {
      const bounds = blockBounds(block);
      for (const corner of corners(bounds)) expectInFrame(corner, camera, block.name);
      expect(frustumOf(camera).intersectsBox(bounds), block.name).toBe(true);
    }
  });

  it('backs away from nominal D=16 to fit the foreground chandelier and narrower aspects', () => {
    const frontZ = (4 + 1.5 / 2) * 1.623;
    const topY = (4.5 + 1.8 / 2) * 1.623;
    const needed = frontZ + (topY - 4) / Math.tan(THREE.MathUtils.degToRad(25)) * 1.04;
    expect(panoramaCameraDistance(16 / 9)).toBeCloseTo(needed, 10);
    expect(needed).toBeCloseTo(18.3348, 4);
    expect(panoramaCameraDistance(1)).toBeGreaterThan(needed);
    expect(panoramaCameraDistance(9 / 16)).toBeGreaterThan(panoramaCameraDistance(1));
  });

  it('reframes correctly when switching views and resizing the same camera', () => {
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 100);
    const target = new THREE.Vector3();
    const root = new THREE.Vector3(-1.8, 1.25, 0);
    frameStageCamera(camera, target, 'panorama', root);
    expect(camera.position.toArray()).toEqual([0, 4, panoramaCameraDistance(16 / 9)]);
    camera.aspect = 9 / 16;
    frameStageCamera(camera, target, 'game', root);
    expect(camera.fov).toBe(40);
    expect(camera.position.toArray()).toEqual([-1.8, 2.15, gameCameraDistance(9 / 16)]);
    expectInFrame(new THREE.Vector3(1.8, 0.05, 0), camera, 'opposite dodge endpoint after resize');
    camera.aspect = 16 / 9;
    frameStageCamera(camera, target, 'panorama', root);
    expect(camera.position.toArray()).toEqual([0, 4, panoramaCameraDistance(16 / 9)]);
    expect(camera.fov).toBe(50);
    for (const block of STAGE_BLOCKS) {
      for (const corner of corners(blockBounds(block))) expectInFrame(corner, camera, `${block.name} after view switch`);
    }
  });
});

describe('StageCamera chandelier AABB visibility, not mesh occlusion', () => {
  const chandelier = STAGE_BLOCKS.find((block) => block.name === 'chandelier')!;
  const bounds = blockBounds(chandelier);

  it('puts the chandelier center behind the default landscape game camera and its AABB outside the frustum', () => {
    const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 100);
    frameStageCamera(camera, new THREE.Vector3(), 'game', new THREE.Vector3(0, 0.05, 0));
    const centerInCameraSpace = bounds.getCenter(new THREE.Vector3()).applyMatrix4(camera.matrixWorldInverse);
    expect(centerInCameraSpace.z).toBeGreaterThan(0); // Cameras look along local -z.
    expect(frustumOf(camera).intersectsBox(bounds)).toBe(false);
    // The center is behind; the full AABB actually straddles the camera plane.
    expect(bounds.min.z).toBeLessThan(camera.position.z);
    expect(bounds.max.z).toBeGreaterThan(camera.position.z);
  });

  it('proves a portrait/high-pose frustum intersection with an interior AABB witness, not puppet occlusion', () => {
    const camera = new THREE.PerspectiveCamera(40, 9 / 16, 0.1, 100);
    frameStageCamera(camera, new THREE.Vector3(), 'game', new THREE.Vector3(0, 1.25, 0));
    const frustum = frustumOf(camera);
    expect(frustum.intersectsBox(bounds)).toBe(true);
    // An actual point inside both volumes rules out a conservative frustum/AABB false positive.
    const witness = new THREE.Vector3(0, bounds.min.y + 0.01, bounds.max.z - 0.01);
    expect(bounds.containsPoint(witness)).toBe(true);
    expect(frustum.containsPoint(witness)).toBe(true);
    expectInFrame(witness, camera, 'portrait chandelier AABB witness');
    expect(corners(bounds).some((corner) => corner.project(camera).y > 1)).toBe(true);
    // This tests a coarse layout volume only, not chandelier triangles or an occlusion ray to the puppet.
  });
});

describe('framePracticeCamera', () => {
  const aspects = [
    { name: '16:9', aspect: 16 / 9 },
    { name: '4:3', aspect: 4 / 3 },
    { name: '1:1', aspect: 1 },
    { name: '9:16', aspect: 9 / 16 },
  ];
  const envelope = new THREE.Box3(new THREE.Vector3(-3.65, -0.25, -1.4), new THREE.Vector3(3.65, 3.25, 1.2));
  const roots = [-2.5, 0, 2.5].flatMap((x) => [0.05, 0.9].map((y) => new THREE.Vector3(x, y, 0)));
  let puppet: ReturnType<typeof createMarionette>;
  let bar: ControlBar;
  const scene = new THREE.Group();

  beforeAll(() => {
    puppet = createMarionette();
    bar = new ControlBar(puppet.root.position, { height: puppet.anchors.ring.y + 0.35, behind: -0.2 });
    scene.add(puppet.root, ...puppet.skinnedMeshes, bar.group);
  });

  afterAll(() => {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      geometries.add(object.geometry);
      (Array.isArray(object.material) ? object.material : [object.material]).forEach((material) => materials.add(material));
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    puppet.skinnedMeshes.forEach((mesh) => mesh.skeleton.dispose());
    scene.clear();
  });

  it.each(aspects)('fits every fixed practice-box corner at $name', ({ aspect }) => {
    const camera = new THREE.PerspectiveCamera(70, aspect, 0.1, 100);
    camera.position.set(4, 8, -2);
    camera.lookAt(-3, 2, 1);
    camera.updateMatrixWorld(true);
    const target = new THREE.Vector3(9, -4, 8);
    framePracticeCamera(camera, target);
    const tan = Math.tan(Math.PI / 9);
    const distance = 1.2 + Math.max(3.65 / (tan * aspect), 1.75 / tan);
    expect(camera.fov).toBe(40);
    expect(camera.aspect).toBe(aspect);
    expect(target.toArray()).toEqual([0, 1.5, 0]);
    expect(camera.position.toArray()).toEqual([0, 1.5, distance]);
    expect(camera.getWorldDirection(new THREE.Vector3()).distanceTo(new THREE.Vector3(0, 0, -1))).toBeLessThan(1e-12);
    expect(camera.quaternion.angleTo(new THREE.Quaternion())).toBe(0);
    for (const corner of corners(envelope)) expectInFrame(corner, camera, `practice box ${aspect}`);
    expect(frustumOf(camera).intersectsBox(envelope)).toBe(true);
  });

  it.each(aspects)('fits actual puppet/control-bar geometry at x=±2.5/0 and y=.05/.9 at $name', ({ aspect }) => {
    const camera = new THREE.PerspectiveCamera(65, aspect, 0.1, 100);
    const target = new THREE.Vector3();
    framePracticeCamera(camera, target);
    const fixedPosition = camera.position.clone();
    for (const root of roots) {
      puppet.root.position.copy(root);
      bar.reset(root);
      scene.updateMatrixWorld(true);
      const puppetBounds = new THREE.Box3().setFromObject(puppet.root, true);
      puppet.skinnedMeshes.forEach((mesh) => puppetBounds.union(new THREE.Box3().setFromObject(mesh, true)));
      const barBounds = new THREE.Box3().setFromObject(bar.group, true);
      expect(puppetBounds.min.y).toBeCloseTo(root.y, 6);
      expect(puppetBounds.max.y).toBeCloseTo(root.y + 1.623, 6);
      expect(barBounds.max.y).toBeCloseTo(root.y + 1.998, 6);
      framePracticeCamera(camera, target);
      expect(camera.position.equals(fixedPosition)).toBe(true);
      expect(target.toArray()).toEqual([0, 1.5, 0]);
      for (const [label, bounds] of [['puppet', puppetBounds], ['control bar', barBounds]] as const) {
        expect(bounds.isEmpty(), label).toBe(false);
        expect(envelope.containsBox(bounds), `${label} at ${root.toArray()}`).toBe(true);
        for (const corner of corners(bounds)) expectInFrame(corner, camera, `${label} at ${root.toArray()}`);
        expect(frustumOf(camera).intersectsBox(bounds), label).toBe(true);
      }
      expectInFrame(puppet.bones.get('ringBone')!.getWorldPosition(new THREE.Vector3()), camera, 'practice head ring');
    }
  });

  it('reframes the same camera after resizing and a legacy view without following the puppet', () => {
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 100);
    const target = new THREE.Vector3();
    for (const { aspect } of aspects) {
      frameStageCamera(camera, target, 'game', new THREE.Vector3(2.5, 0.9, 0));
      camera.aspect = aspect;
      framePracticeCamera(camera, target);
      expect(target.toArray()).toEqual([0, 1.5, 0]);
      expect(camera.position.x).toBe(0);
      expect(camera.position.y).toBe(1.5);
      expect(camera.fov).toBe(40);
      for (const corner of corners(envelope)) expectInFrame(corner, camera, `resized practice box ${aspect}`);
    }
  });

  it('preserves the vertical envelope on very wide displays', () => {
    const camera = new THREE.PerspectiveCamera(60, 4, 0.1, 100);
    framePracticeCamera(camera, new THREE.Vector3());
    expect(camera.position.z).toBeCloseTo(1.2 + 1.75 / Math.tan(Math.PI / 9), 12);
    for (const corner of corners(envelope)) expectInFrame(corner, camera, 'wide practice box');
    expect(new THREE.Vector3(0, 3.25, 1.2).project(camera).y).toBeCloseTo(1, 12);
    expect(new THREE.Vector3(0, -0.25, 1.2).project(camera).y).toBeCloseTo(-1, 12);
  });
});
