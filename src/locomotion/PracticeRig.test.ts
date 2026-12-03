import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createMarionette } from '../puppet/createMarionette';
import { MarionetteSprings } from '../puppet/MarionetteSprings';
import { RootMotion } from '../secondary/RootMotion';
import { LegSpring } from '../secondary/LegSpring';
import { ControlBar } from '../secondary/ControlBar';
import { StringSet } from '../secondary/StringSet';
import { JumpLocomotion } from './JumpLocomotion';
import { FingerController, followPalmX, type HandSample } from '../input/FingerController';

// Include skinned meshes outside root and the moving control bar, not just root coordinates.
describe('practice rig motion envelope', () => {
  it.each(['jump', 'palm'] as const)('keeps the complete %s rig above the floor and clear of curtains', (input) => {
    const puppet = createMarionette();
    const locomotion = new JumpLocomotion(puppet.root);
    const finger = new FingerController();
    let handSample: HandSample | null = null;
    const motion = new RootMotion(puppet.root);
    const springs = new MarionetteSprings(puppet);
    const legs = new LegSpring(puppet);
    const bar = new ControlBar(puppet.root.position, { height: puppet.anchors.ring.y + .35, behind: -.2 });
    bar.setFollowBounds({ x: .35, y: .01, z: .04 });
    const strings = new StringSet(puppet, bar);
    const scene = new THREE.Group();
    scene.add(puppet.root, ...puppet.skinnedMeshes, bar.group, strings.group);
    for (const side of ['L', 'R'] as const) {
      const name = `upper_arm${side}`;
      puppet.bones.get(name)!.quaternion.copy(puppet.restQuaternions.get(name)!).multiply(
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), side === 'L' ? -.8 : .8),
      );
    }
    const bounds = new THREE.Box3();
    let minSole = Infinity;
    let maxWidth = 0;
    let maxTop = 0;
    let maxDepth = 0;
    try {
      for (let frame = 0; frame < 600; frame++) {
        const dt = 1 / 120;
        if (input === 'palm') {
          const fraction = (frame % 180) / 179;
          const palmX = frame < 180 || frame >= 540 ? .1 + .8 * fraction : .9 - .8 * fraction;
          const capturedAt = frame * 1000 / 120;
          const hand = { handedness: 'Right', landmarks: Array.from({ length: 21 }, () => ({ x: 1 - palmX, y: .5, z: 0 })) };
          if (frame % 4 === 0) handSample = { id: frame, capturedAt, aspect: 16 / 9, hands: frame === 360 ? [] : [hand] };
          const state = finger.update(handSample, capturedAt);
          if (state.phase === 'tracking') {
            puppet.root.position.x = followPalmX(puppet.root.position.x, state.targetX, dt);
          }
          expect(puppet.root.position.y).toBe(.05);
        } else {
          locomotion.update(dt, { axisX: frame < 180 ? 1 : frame < 540 ? -1 : 0, jumpPressed: frame % 120 === 0 });
        }
        motion.update(dt);
        springs.update(dt, motion);
        legs.update(dt, motion);
        bar.update(dt, puppet.root.position, motion);
        strings.update(dt);
        if (frame % 4 !== 0) continue;
        scene.updateMatrixWorld(true);
        bounds.setFromObject(puppet.root, true);
        for (const mesh of puppet.skinnedMeshes) bounds.union(new THREE.Box3().setFromObject(mesh, true));
        bounds.union(new THREE.Box3().setFromObject(bar.group, true));
        // Line2 position attributes are screen-space extrusion quads, not the rope path.
        for (const entry of strings.entries) {
          for (const point of entry.rope.renderPoints()) bounds.expandByPoint(new THREE.Vector3(point.x, point.y, point.z));
        }
        const x = puppet.root.position.x;
        maxWidth = Math.max(maxWidth, bounds.max.x - x, x - bounds.min.x);
        maxTop = Math.max(maxTop, bounds.max.y - puppet.root.position.y);
        maxDepth = Math.max(maxDepth, Math.abs(bounds.min.z), Math.abs(bounds.max.z));
        for (const side of ['L', 'R']) {
          minSole = Math.min(minSole, new THREE.Box3().setFromObject(puppet.bones.get(`foot${side}`)!, true).min.y);
        }
        expect(bounds.min.x).toBeGreaterThan(-3.5706 + .2);
        expect(bounds.max.x).toBeLessThan(3.5706 - .2);
        expect(bounds.max.y).toBeLessThan(3.25);
      }
      expect.soft(minSole).toBeGreaterThanOrEqual(.01);
      expect.soft(maxWidth).toBeLessThanOrEqual(.85);
      expect.soft(maxTop).toBeLessThanOrEqual(2.20);
      expect.soft(maxDepth).toBeLessThanOrEqual(.45);
    } finally {
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        geometries.add(object.geometry);
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
      });
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
      puppet.skinnedMeshes.forEach((mesh) => mesh.skeleton.dispose());
    }
  });
});
