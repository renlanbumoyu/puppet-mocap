export type GestureAxis = -1 | 0 | 1;

export type GestureKind = 'none' | 'left' | 'right' | 'up' | 'down';

export interface GestureIntent {
  kind: GestureKind;
  dx: GestureAxis;
  dy: GestureAxis;
  confidence: number;
}

export const GESTURE_VECTORS: Record<
  GestureKind,
  readonly [GestureAxis, GestureAxis]
> = {
  none: [0, 0],
  left: [-1, 0],
  right: [1, 0],
  up: [0, 1],
  down: [0, -1],
};

export function createGestureIntent(
  kind: GestureKind,
  confidence = kind === 'none' ? 0 : 1,
): GestureIntent {
  const [dx, dy] = GESTURE_VECTORS[kind];
  return { kind, dx, dy, confidence };
}
