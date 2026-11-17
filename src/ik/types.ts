export type AxisData = [number, number, number];

/** MediaPipe pose / hand landmark 的最小结构 */
export interface LandmarkLike {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}