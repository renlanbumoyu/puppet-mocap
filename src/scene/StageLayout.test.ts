import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGestureIntent } from '../gesture/GestureTypes';
import { Locomotion } from '../locomotion/Locomotion';
import { createMarionette } from '../puppet/createMarionette';
import { ControlBar } from '../secondary/ControlBar';
import {
  blockBounds, CURTAIN_LAYOUT, PUPPET_ANCHORS, SIDE_CURTAINS, spotFootprint,
  STAGE_BLOCKS, STAGE_BOUNDS, STAGE_ENVELOPE, STAGE_POSES, U_PER_WU, WU_PER_U,
} from './StageLayout';

function corners(box: THREE.Box3): THREE.Vector3[] {
  return [box.min.x, box.max.x].flatMap((x) =>
    [box.min.y, box.max.y].flatMap((y) =>
      [box.min.z, box.max.z].map((z) => new THREE.Vector3(x, y, z))));
}

function expectVector(actual: THREE.Vector3, expected: readonly number[], digits = 6): void {
  actual.toArray().forEach((value, i) => expect(value).toBeCloseTo(expected[i], digits));
}

function boundsOf(name: string): THREE.Box3 {
  const block = STAGE_BLOCKS.find((entry) => entry.name === name);
  expect(block, name).toBeDefined();
  return blockBounds(block!);
}

describe('StageLayout real rest-pose scale anchors', () => {
  let puppet: ReturnType<typeof createMarionette>;
  let bar: ControlBar;
  const scene = new THREE.Group();

  beforeAll(() => {
    puppet = createMarionette();
    // Match main.ts, not ControlBar's historical 1.6 default or a rounded audit constant.
    bar = new ControlBar(puppet.root.position, { height: puppet.anchors.ring.y + 0.35, behind: -0.2 });
    scene.add(puppet.root, ...puppet.skinnedMeshes, bar.group);
    scene.updateMatrixWorld(true);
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

  it('measures the actual root Box3, without rescaling the rig or including detached skinned siblings', () => {
    const box = new THREE.Box3().setFromObject(puppet.root);
    const size = box.getSize(new THREE.Vector3());
    expectVector(puppet.root.scale, [1, 1, 1]);
    expectVector(size, [1.44, 1.623, 0.3275]);
    expect(box.min.y).toBeCloseTo(0, 6);
    expect(size.x).toBeCloseTo(PUPPET_ANCHORS.width, 6);
    expect(size.y).toBeCloseTo(PUPPET_ANCHORS.height, 6);
    expect(size.z).toBeCloseTo(PUPPET_ANCHORS.depth, 6);
    expect(size.y * U_PER_WU).toBeCloseTo(1, 6);
    expect(WU_PER_U).toBeCloseTo(size.y, 6);
    expect(U_PER_WU * WU_PER_U).toBeCloseTo(1, 12);
  });

  it('measures the head/ring and real control-bar bounds rather than treating bar height as its top', () => {
    const head = new THREE.Box3().setFromObject(puppet.bones.get('head')!);
    const ring = puppet.bones.get('ringBone')!.getWorldPosition(new THREE.Vector3());
    expectVector(ring, [0, 1.618, 0]);
    expectVector(puppet.anchors.ring, ring.toArray());
    expectVector(puppet.anchors.headTop, ring.toArray());
    expect(ring.y).toBeCloseTo(PUPPET_ANCHORS.headTop, 6);
    expect(head.containsPoint(ring)).toBe(true);
    expect(head.max.y).toBeCloseTo(1.623, 6);

    const box = new THREE.Box3().setFromObject(bar.group);
    expectVector(bar.group.position, [0, 1.968, -0.2]);
    // The design's 1.97 is rounded to two decimals; geometry uses 1.618 + 0.35.
    expect(bar.group.position.y).toBeCloseTo(PUPPET_ANCHORS.barHeight, 2);
    expectVector(box.min, [-0.35, 1.938, -0.35]);
    expectVector(box.max, [0.35, 1.998, -0.05]);
    expect(box.min.y - head.max.y).toBeCloseTo(0.315, 6);
  });
});

describe('StageLayout physical blocks and design envelope', () => {
  it('converts arbitrary translated block sizes to all eight world-space corners', () => {
    const box = blockBounds({ center: [-3, 2, 5], size: [4, 6, 8] });
    expectVector(box.min, [-5, -1, 1]);
    expectVector(box.max, [-1, 5, 9]);
    expect(box.getSize(new THREE.Vector3()).toArray()).toEqual([4, 6, 8]);
  });

  it('places the floor surface at zero with exact apron/back coordinates and a flush cyc', () => {
    const floor = boundsOf('floor');
    expectVector(floor.min, [-6.9789, -0.1623, -6]);
    expectVector(floor.max, [6.9789, 0, 2.5]);
    expect(floor.max.y).toBe(STAGE_BOUNDS.floorY);
    expect(floor.min.z).toBe(STAGE_BOUNDS.backZ);
    expect(floor.max.z).toBe(STAGE_BOUNDS.frontZ);
    expect(floor.getSize(new THREE.Vector3()).x * U_PER_WU).toBeCloseTo(8.6, 10);
    expect(floor.max.z - floor.min.z).toBe(8.5);
    const cyc = boundsOf('cyc');
    expect(cyc.max.z).toBeCloseTo(floor.min.z, 10);
    expect(cyc.min.x).toBeCloseTo(floor.min.x, 10);
    expect(cyc.max.x).toBeCloseTo(floor.max.x, 10);
    expect(cyc.max.y).toBeGreaterThanOrEqual(9);
  });

  it('builds three solid frame AABBs around a genuinely empty 12 x 9 wu opening', () => {
    const frames = STAGE_BLOCKS.filter((block) => block.kind === 'frame');
    expect(frames.map((block) => block.name).sort()).toEqual(['frame--1', 'frame-1', 'frame-lintel']);
    const left = boundsOf('frame--1');
    const right = boundsOf('frame-1');
    const lintel = boundsOf('frame-lintel');
    const floor = boundsOf('floor');
    expect(left.max.x).toBeCloseTo(-6, 10);
    expect(right.min.x).toBeCloseTo(6, 10);
    expect(lintel.min.y).toBeCloseTo(9, 10);
    expect(right.min.x - left.max.x).toBeCloseTo(12, 10);
    expect(lintel.min.y - floor.max.y).toBeCloseTo(9, 10);
    expect(STAGE_BOUNDS.openingHalfWidth).toBeCloseTo(right.min.x, 10);
    expect(STAGE_BOUNDS.openingHeight).toBeCloseTo(lintel.min.y, 10);
    expect(STAGE_BOUNDS.prosceniumZ).toBeCloseTo(1.80153, 10);
    expect(12 * U_PER_WU).toBeCloseTo(7.3937, 4);
    expect(9 * U_PER_WU).toBeCloseTo(5.5453, 4);

    const opening = new THREE.Box3(new THREE.Vector3(-6, 0, left.min.z), new THREE.Vector3(6, 9, left.max.z));
    for (const frame of frames) {
      const box = blockBounds(frame);
      const overlap = box.clone().intersect(opening).getSize(new THREE.Vector3());
      expect(overlap.x * overlap.y * overlap.z).toBeCloseTo(0, 10); // Shared faces are not solid volume.
      const center = box.getCenter(new THREE.Vector3());
      expect(new THREE.Ray(new THREE.Vector3(center.x, center.y, 16), new THREE.Vector3(0, 0, -1))
        .intersectsBox(box)).toBe(true);
      for (const x of [-5.99, 0, 5.99]) {
        for (const y of [0.01, 4.5, 8.99]) {
          expect(new THREE.Ray(new THREE.Vector3(x, y, 16), new THREE.Vector3(0, 0, -1))
            .intersectsBox(box), `${frame.name} blocks the opening at ${x},${y}`).toBe(false);
        }
      }
    }
  });

  it('keeps M0 test poses separate from unchanged, exercised Locomotion defaults', () => {
    expect(STAGE_ENVELOPE).toEqual({ radius: 1.8, minY: 0.05, maxY: 1.25 });
    expect(Object.values(STAGE_POSES).map((pose) => pose.position)).toEqual([
      null, [0, 0.05, 0], [0, 1.25, 0], [-1.8, 0.05, 0], [-1.8, 1.25, 0], [1.8, 0.05, 0], [1.8, 1.25, 0],
    ]);
    const root = new THREE.Object3D();
    root.position.y = 0.05;
    const locomotion = new Locomotion(root);
    expect(locomotion.settings).toEqual({
      horizontalSpeed: 1.2, verticalSpeed: 0.7, horizontalAcceleration: 4,
      verticalAcceleration: 3, stageRadius: 1.1, maxHeight: 0.8,
    });
    for (const [kind, x, y] of [['right', 1.1, 0.05], ['left', -1.1, 0.05], ['up', 0, 0.85], ['down', 0, 0.05]] as const) {
      locomotion.reset();
      for (let i = 0; i < 300; i++) locomotion.update(1 / 60, createGestureIntent(kind));
      expectVector(root.position, [x, y, 0]);
      expect(locomotion.state.vx).toBe(0);
      expect(locomotion.state.vy).toBe(0);
    }
  });

  it('leaves a visible projected span of every side curtain inside the open main curtain at D=16', () => {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    camera.position.set(0, 4, 16);
    camera.lookAt(0, 4, 0);
    camera.updateMatrixWorld(true);
    expect(SIDE_CURTAINS).toHaveLength(6);
    for (const curtain of SIDE_CURTAINS) {
      const side = Math.sign(curtain.center[0]);
      const main = blockBounds({
        center: [side * CURTAIN_LAYOUT.openCenter, (CURTAIN_LAYOUT.top + CURTAIN_LAYOUT.bottom) / 2, CURTAIN_LAYOUT.z],
        size: [CURTAIN_LAYOUT.openWidth, CURTAIN_LAYOUT.top - CURTAIN_LAYOUT.bottom, CURTAIN_LAYOUT.depth],
      });
      const box = blockBounds(curtain);
      expect(box.max.z).toBeLessThan(main.min.z);
      const mainXs = corners(main).map((point) => side * point.project(camera).x);
      const innerEdge = Math.min(...mainXs); // Conservative edge across the main panel's full depth.
      const projected = corners(box).map((point) => point.project(camera));
      const sideXs = projected.map((point) => side * point.x);
      const visibleSpan = Math.min(innerEdge, Math.max(...sideXs)) - Math.min(...sideXs);
      expect(visibleSpan, curtain.name).toBeGreaterThan(0);
      expect(projected.some((point) => side * point.x < innerEdge && Math.abs(point.y) < 1 && point.z > -1 && point.z < 1), curtain.name).toBe(true);
      // Partial overlap is allowed: do not require every corner to be unoccluded.
    }
  });
});

const spotCases = [
  { name: 'default', position: [0, 4.5, 2.9], target: [0, 0.9, 0], floorY: 0 },
  { name: 'quarter-turn and raised floor', position: [2, 7, -3], target: [-0.9, 3.4, -3], floorY: 2.5 },
  { name: 'oblique translated', position: [3, 6, -4], target: [1, 2, -1], floorY: -0.75 },
  { name: 'vertical translated', position: [-2, 4, 1], target: [-2, -3, 1], floorY: 1.25 },
];

describe('spotFootprint cone/plane geometry', () => {
  it('matches the default real cone, not its axis landing or a tangent-plane approximation', () => {
    const position = new THREE.Vector3(0, 4.5, 2.9);
    const target = new THREE.Vector3(0, 0.9, 0);
    const footprint = spotFootprint(position, target, 0.36)!;
    expect(footprint).not.toBeNull();
    expectVector(footprint.center, [0, 0, -1.66], 2);
    expect(footprint.minorRadius).toBeCloseTo(2.28, 2);
    expect(footprint.majorRadius).toBeCloseTo(3.08, 2);
    expectVector(footprint.majorDirection, [0, 0, -1]);
    const beta = Math.atan2(2.9, 3.6);
    const near = 2.9 - 4.5 * Math.tan(beta - 0.36);
    const far = 2.9 - 4.5 * Math.tan(beta + 0.36);
    expect(footprint.center.z).toBeCloseTo((near + far) / 2, 10);
    expect(footprint.majorRadius).toBeCloseTo((near - far) / 2, 10);
    const axisLanding = position.clone().addScaledVector(footprint.axis, footprint.axisLength);
    expectVector(axisLanding, [0, 0, -0.725]);
    expect(footprint.center.distanceTo(axisLanding)).toBeGreaterThan(0.9);
    expectVector(position, [0, 4.5, 2.9]);
    expectVector(target, [0, 0.9, 0]);
  });

  describe.each(spotCases)('$name', ({ position, target, floorY }) => {
    it.each([0.1, 0.36, 0.55])('agrees with independent cone rays and cone-surface samples at angle %s', (angle) => {
      const source = new THREE.Vector3(...position);
      const aim = new THREE.Vector3(...target);
      const footprint = spotFootprint(source, aim, angle, floorY)!;
      expect(footprint).not.toBeNull();
      const axis = aim.clone().sub(source).normalize();
      const rayU = new THREE.Vector3().crossVectors(axis, new THREE.Vector3(1, 0, 0)).normalize();
      const rayV = new THREE.Vector3().crossVectors(axis, rayU).normalize();
      const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), -floorY);
      const minor = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), footprint.majorDirection);
      expect(footprint.majorDirection.y).toBe(0);
      expect(footprint.majorDirection.length()).toBeCloseTo(1, 12);
      expect(footprint.majorRadius).toBeGreaterThan(0);
      expect(footprint.minorRadius).toBeGreaterThan(0);
      expectVector(footprint.axis, axis.toArray(), 12);
      const axisHit = new THREE.Ray(source, axis).intersectPlane(floor, new THREE.Vector3())!;
      expect(footprint.axisLength).toBeCloseTo(axisHit.distanceTo(source), 10);

      for (let i = 0; i < 48; i++) {
        const theta = i * 2 * Math.PI / 48;
        const direction = axis.clone().multiplyScalar(Math.cos(angle))
          .addScaledVector(rayU, Math.sin(angle) * Math.cos(theta))
          .addScaledVector(rayV, Math.sin(angle) * Math.sin(theta));
        const hit = new THREE.Ray(source, direction).intersectPlane(floor, new THREE.Vector3());
        expect(hit).not.toBeNull();
        expect(hit!.y).toBeCloseTo(floorY, 10);
        const relative = hit!.clone().sub(footprint.center);
        const ellipseValue = (relative.dot(footprint.majorDirection) / footprint.majorRadius) ** 2
          + (relative.dot(minor) / footprint.minorRadius) ** 2;
        expect(ellipseValue).toBeCloseTo(1, 10);

        const sample = footprint.center.clone()
          .addScaledVector(footprint.majorDirection, footprint.majorRadius * Math.cos(theta))
          .addScaledVector(minor, footprint.minorRadius * Math.sin(theta));
        expect(sample.y).toBeCloseTo(floorY, 12);
        const fromSource = sample.sub(source);
        expect(fromSource.dot(axis)).toBeGreaterThan(0); // Forward cone, not its mirrored nappe.
        expect(fromSource.dot(axis) ** 2).toBeCloseTo(Math.cos(angle) ** 2 * fromSource.lengthSq(), 9);
      }
    });
  });

  it('reduces to a circle for a vertical light over an offset floor', () => {
    const footprint = spotFootprint(new THREE.Vector3(3, 5, -2), new THREE.Vector3(3, 0, -2), 0.36, 1.5)!;
    expectVector(footprint.center, [3, 1.5, -2]);
    expect(footprint.majorRadius).toBeCloseTo(3.5 * Math.tan(0.36), 12);
    expect(footprint.minorRadius).toBeCloseTo(footprint.majorRadius, 12);
    expect(footprint.axisLength).toBe(3.5);
  });

  it.each([
    { name: 'source on floor', position: [0, 0, 0], target: [0, -1, 0], angle: 0.36 },
    { name: 'source below floor', position: [0, -1, 0], target: [0, -2, 0], angle: 0.36 },
    { name: 'zero axis', position: [0, 1, 0], target: [0, 1, 0], angle: 0.36 },
    { name: 'upward axis', position: [0, 1, 0], target: [0, 2, 0], angle: 0.36 },
    { name: 'horizontal axis', position: [0, 1, 0], target: [1, 1, 0], angle: 0.36 },
    { name: 'unbounded shallow cone', position: [0, 1, 0], target: [4, 0, 0], angle: 0.36 },
    { name: 'zero angle', position: [0, 1, 0], target: [0, 0, 0], angle: 0 },
    { name: 'negative angle', position: [0, 1, 0], target: [0, 0, 0], angle: -0.1 },
    { name: 'hemisphere', position: [0, 1, 0], target: [0, 0, 0], angle: Math.PI / 2 },
    { name: 'over hemisphere', position: [0, 1, 0], target: [0, 0, 0], angle: 2 },
  ])('returns null for $name rather than claiming a bounded ellipse', ({ position, target, angle }) => {
    expect(spotFootprint(new THREE.Vector3(...position), new THREE.Vector3(...target), angle)).toBeNull();
  });
});
