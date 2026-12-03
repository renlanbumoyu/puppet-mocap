import * as THREE from 'three';
import { blockBounds, STAGE_BLOCKS, STAGE_ENVELOPE } from './StageLayout';

export type StageView = 'panorama' | 'game';
export const STAGE_ASPECTS = {
  window: { label: '跟随窗口', value: null },
  landscape: { label: '16:9 横屏', value: 16 / 9 },
  square: { label: '1:1 方形', value: 1 },
  portrait: { label: '9:16 竖屏', value: 9 / 16 },
} as const;
export type StageAspect = keyof typeof STAGE_ASPECTS;

export function gameCameraDistance(aspect: number): number {
  return Math.max(6, 2 * STAGE_ENVELOPE.radius / (Math.tan(THREE.MathUtils.degToRad(20)) * aspect) * 1.08);
}

export function panoramaCameraDistance(aspect: number): number {
  const tan = Math.tan(THREE.MathUtils.degToRad(25));
  let distance = 16;
  for (const block of STAGE_BLOCKS) {
    const bounds = blockBounds(block);
    for (const x of [bounds.min.x, bounds.max.x]) {
      for (const y of [bounds.min.y, bounds.max.y]) {
        distance = Math.max(distance, bounds.max.z + Math.max(Math.abs(x) / aspect, Math.abs(y - 4)) / tan * 1.04);
      }
    }
  }
  return distance;
}

export function frameStageCamera(
  camera: THREE.PerspectiveCamera,
  target: THREE.Vector3,
  view: StageView,
  root: THREE.Vector3,
): void {
  camera.fov = view === 'game' ? 40 : 50;
  if (view === 'game') {
    target.set(root.x, root.y + 0.9, 0);
    camera.position.set(target.x, target.y, gameCameraDistance(camera.aspect));
  } else {
    target.set(0, 4, 0);
    camera.position.set(0, 4, panoramaCameraDistance(camera.aspect));
  }
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

export function framePracticeCamera(camera: THREE.PerspectiveCamera, target: THREE.Vector3): void {
  const tan = Math.tan(THREE.MathUtils.degToRad(20));
  const distance = 1.2 + Math.max(3.65 / (tan * camera.aspect), 1.75 / tan);
  camera.fov = 40;
  target.set(0, 1.5, 0);
  camera.position.set(0, 1.5, distance);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}
