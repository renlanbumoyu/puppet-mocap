import * as THREE from 'three';

export const SUSPENSION_OFFSET = 0.05;

export function setSuspension(
  root: THREE.Object3D,
  offset: number = SUSPENSION_OFFSET,
): void {
  root.position.y = offset;
}
