export interface LocomotionTuning {
  horizontalSpeed: number;
  verticalSpeed: number;
  horizontalAcceleration: number;
  verticalAcceleration: number;
  stageRadius: number;
  maxHeight: number;
}

export const DEFAULT_LOCOMOTION_TUNING: LocomotionTuning = {
  horizontalSpeed: 1.2,
  verticalSpeed: 0.7,
  horizontalAcceleration: 4.0,
  verticalAcceleration: 3.0,
  stageRadius: 1.1,
  maxHeight: 0.8,
};
