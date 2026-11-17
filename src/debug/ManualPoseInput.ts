import type { GestureTuning } from '../gesture/GestureTuning';
import type { LandmarkLike } from '../ik';
import {
  createSyntheticPose,
  type SyntheticPoseName,
} from '../gesture/syntheticPose';

export class ManualPoseInput {
  private name: SyntheticPoseName = 'neutral';
  private pose: LandmarkLike[] = createSyntheticPose(this.name);

  get poseName(): SyntheticPoseName {
    return this.name;
  }

  get landmarks(): LandmarkLike[] {
    return this.pose;
  }

  setPose(name: SyntheticPoseName, tuning: GestureTuning): void {
    this.name = name;
    this.pose = createSyntheticPose(name, tuning);
  }

  refresh(tuning: GestureTuning): void {
    this.pose = createSyntheticPose(this.name, tuning);
  }

  clear(tuning: GestureTuning): void {
    this.setPose('neutral', tuning);
  }
}
