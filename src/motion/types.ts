import type { AxisData, LandmarkLike } from '../ik';

/** 一帧动捕输入：都是 MediaPipe 原始归一化坐标。 */
export interface MocapFrame {
  pose: LandmarkLike[] | null;
  leftHand: LandmarkLike[] | null;
  rightHand: LandmarkLike[] | null;
}

export type PoseComplexity = 'lite' | 'full';

export interface BakedAxes {
  armAxes: { L: AxisData | null; R: AxisData | null };
  legAxes: { L: AxisData | null; R: AxisData | null };
  handAxes: Record<string, AxisData>;
}

export interface MotionConfig {
  hands?: boolean;
  legs?: boolean;
  smoothness?: number;
  axes?: BakedAxes;
  debug?: boolean;
}

export interface MocapSourceOptions {
  video: HTMLVideoElement;
  hands?: boolean;
  complexity?: PoseComplexity;
  onReady?: () => void;
  onProgress?: (loaded: number, total: number) => void;
  onError?: (message: string) => void;
}