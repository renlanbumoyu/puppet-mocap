import * as THREE from 'three';

export const WU_PER_U = 1.623;
export const U_PER_WU = 1 / WU_PER_U;

export const PUPPET_ANCHORS = {
  height: 1.623,
  width: 1.44,
  depth: 0.3275,
  headTop: 1.618,
  barHeight: 1.97,
} as const;

export const STAGE_BOUNDS = {
  openingHalfWidth: 6,
  openingHeight: 9,
  floorY: 0,
  backZ: -6,
  frontZ: 2.5,
  prosceniumZ: 1.11 * WU_PER_U,
} as const;

// This is the design envelope, not the active locomotion tuning.
export const STAGE_ENVELOPE = { radius: 1.8, minY: 0.05, maxY: 1.25 } as const;

export const CURTAIN_LAYOUT = {
  top: 9,
  bottom: 0.02,
  z: WU_PER_U,
  closedWidth: 4 * WU_PER_U,
  closedCenter: 2 * WU_PER_U,
  openWidth: WU_PER_U,
  openCenter: 3.5 * WU_PER_U,
  depth: 0.3 * WU_PER_U,
} as const;

export interface StageBlock {
  name: string;
  kind: 'floor' | 'wall' | 'cyc' | 'frame' | 'column' | 'balcony' | 'chandelier';
  center: readonly [number, number, number];
  size: readonly [number, number, number];
}

const u = (value: number) => value * WU_PER_U;

export const STAGE_BLOCKS: readonly StageBlock[] = [
  { name: 'floor', kind: 'floor', center: [0, -u(0.05), -1.75], size: [u(8.6), u(0.1), 8.5] },
  { name: 'cyc', kind: 'cyc', center: [0, u(2.8), -6 - u(0.025)], size: [u(8.6), u(5.6), u(0.05)] },
  ...([-1, 1] as const).flatMap((side): StageBlock[] => [
    { name: `frame-${side}`, kind: 'frame', center: [side * (6 + u(0.3)), u(3.15), u(1.11)], size: [u(0.6), u(6.3), u(0.4)] },
    { name: `column-${side}`, kind: 'column', center: [side * u(3.95), u(2.75), u(1.11)], size: [u(0.5), u(5.5), u(0.5)] },
    { name: `wall-${side}`, kind: 'wall', center: [side * u(4.2), u(2.8), -u(1)], size: [u(0.2), u(5.6), u(6)] },
    ...([1.5, 2.9, 4.3] as const).map((y, tier): StageBlock => ({
      name: `balcony-${side}-${tier}`, kind: 'balcony', center: [side * u(4.5), u(y), u(2)], size: [u(2), u(1.2), u(1.5)],
    })),
  ]),
  { name: 'frame-lintel', kind: 'frame', center: [0, (9 + u(6.3)) / 2, u(1.11)], size: [u(8.6), u(6.3) - 9, u(0.4)] },
  { name: 'chandelier', kind: 'chandelier', center: [0, u(4.5), u(4)], size: [u(1.5), u(1.8), u(1.5)] },
];

export const SIDE_CURTAINS = ([-1, 1] as const).flatMap((side) =>
  [0.5, -0.5, -1.5].map((z, row) => ({
    name: `side-curtain-${side}-${row}`,
    center: [side * u(row === 1 ? 2.8 : 2.6), u(2.75), u(z)] as const,
    size: [u(0.8), u(5.5), u(0.2)] as const,
  })),
);

export function blockBounds(block: Pick<StageBlock, 'center' | 'size'>): THREE.Box3 {
  return new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...block.center), new THREE.Vector3(...block.size));
}

export const STAGE_POSES = {
  live: { label: '实时输入', position: null },
  center: { label: '中央 · 低位', position: [0, 0.05, 0] },
  high: { label: '中央 · 高位', position: [0, 1.25, 0] },
  leftLow: { label: '左侧 · 低位', position: [-1.8, 0.05, 0] },
  leftHigh: { label: '左侧 · 高位', position: [-1.8, 1.25, 0] },
  rightLow: { label: '右侧 · 低位', position: [1.8, 0.05, 0] },
  rightHigh: { label: '右侧 · 高位', position: [1.8, 1.25, 0] },
} as const;
export type StagePose = keyof typeof STAGE_POSES;

export interface SpotFootprint {
  center: THREE.Vector3;
  majorDirection: THREE.Vector3;
  majorRadius: number;
  minorRadius: number;
  axis: THREE.Vector3;
  axisLength: number;
}

export function spotFootprint(
  position: THREE.Vector3,
  target: THREE.Vector3,
  angle: number,
  floorY = 0,
): SpotFootprint | null {
  const axis = target.clone().sub(position).normalize();
  const height = position.y - floorY;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const horizontalSq = axis.x * axis.x + axis.z * axis.z;
  const denominator = cos * cos - horizontalSq;
  if (height <= 0 || angle <= 0 || angle >= Math.PI / 2 || axis.y >= -sin || denominator <= 0) return null;
  const majorDirection = new THREE.Vector3(axis.x, 0, axis.z);
  const center = position.clone().addScaledVector(majorDirection, height * -axis.y / denominator);
  center.y = floorY;
  if (horizontalSq > 1e-12) majorDirection.normalize();
  else majorDirection.set(0, 0, 1);
  return {
    center,
    majorDirection,
    majorRadius: height * cos * sin / denominator,
    minorRadius: height * sin / Math.sqrt(denominator),
    axis,
    axisLength: height / -axis.y,
  };
}
