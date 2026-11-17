import { describe, expect, it } from 'vitest';
import type { LandmarkLike } from '../ik';
import { GestureRecognizer, type MoveGesture } from './GestureRecognizer';
import {
  createSyntheticPose,
  SYNTHETIC_ASPECT,
  type SyntheticPoseName,
} from './syntheticPose';

const STEP = 1 / 60;

function feed(
  recognizer: GestureRecognizer,
  pose: LandmarkLike[] | null,
  frames: number,
): void {
  for (let i = 0; i < frames; i++) {
    recognizer.update(STEP, pose, SYNTHETIC_ASPECT);
  }
}

const GESTURES: MoveGesture[] = ['left', 'right', 'up', 'down'];

describe('GestureRecognizer 规范姿态', () => {
  it.each(GESTURES)('%s 规范姿态分数为 1 并在保持后激活', (kind) => {
    const recognizer = new GestureRecognizer();
    const pose = createSyntheticPose(kind as SyntheticPoseName);

    const first = recognizer.update(STEP, pose, SYNTHETIC_ASPECT);
    expect(first.scores[kind]).toBeCloseTo(1, 6);
    expect(first.gates[kind]).toBe(true);
    expect(first.active).toBe('none');

    feed(recognizer, pose, 10);
    const held = recognizer.update(STEP, pose, SYNTHETIC_ASPECT);
    expect(held.active).toBe(kind);
    expect(held.intent.kind).toBe(kind);
    expect(held.intent.dx).toBe(
      kind === 'left' ? -1 : kind === 'right' ? 1 : 0,
    );
    expect(held.intent.dy).toBe(kind === 'up' ? 1 : kind === 'down' ? -1 : 0);
  });

  it('中立姿态不触发任何手势', () => {
    const recognizer = new GestureRecognizer();
    const pose = createSyntheticPose('neutral');

    feed(recognizer, pose, 60);
    const result = recognizer.update(STEP, pose, SYNTHETIC_ASPECT);
    expect(result.active).toBe('none');
    expect(result.scores.left).toBeLessThan(0.8);
    expect(result.scores.right).toBeLessThan(0.8);
    expect(result.scores.up).toBeLessThan(0.8);
    expect(result.gates.down).toBe(false);
  });

  it('左移姿态镜像后只匹配右移', () => {
    const recognizer = new GestureRecognizer();
    const pose = createSyntheticPose('right');
    const result = recognizer.update(STEP, pose, SYNTHETIC_ASPECT);

    expect(result.scores.right).toBeCloseTo(1, 6);
    expect(result.scores.left).toBeLessThan(0.5);
    expect(result.gates.right).toBe(true);
    expect(result.gates.left).toBe(false);
  });

  it('指向臂正确但支撑臂不弯时左移被拒绝', () => {
    const recognizer = new GestureRecognizer();
    const left = createSyntheticPose('left');
    const right = createSyntheticPose('right');
    const indices = [12, 14, 16] as const;
    for (const index of indices) {
      left[index] = { ...right[index] };
    }

    feed(recognizer, left, 30);
    const result = recognizer.update(STEP, left, SYNTHETIC_ASPECT);
    expect(result.scores.left).toBeLessThan(0.8);
    expect(result.gates.left).toBe(false);
    expect(result.active).toBe('none');
  });

  it('双臂直直垂下不会触发下移', () => {
    const recognizer = new GestureRecognizer();
    const pose = createSyntheticPose('neutral');
    const result = recognizer.update(STEP, pose, SYNTHETIC_ASPECT);

    expect(result.scores.down).toBeLessThan(0.8);
    expect(result.gates.down).toBe(false);
  });

  it('只举一只手不会触发上移', () => {
    const recognizer = new GestureRecognizer();
    const pose = createSyntheticPose('neutral');
    const up = createSyntheticPose('up');
    const indices = [11, 13, 15] as const;
    for (const index of indices) {
      pose[index] = { ...up[index] };
    }

    feed(recognizer, pose, 30);
    const result = recognizer.update(STEP, pose, SYNTHETIC_ASPECT);
    expect(result.scores.up).toBeLessThan(0.8);
    expect(result.active).toBe('none');
  });
});

describe('GestureRecognizer 状态机', () => {
  it('未达到 holdEnter 时不激活', () => {
    const recognizer = new GestureRecognizer();
    const pose = createSyntheticPose('up');

    feed(recognizer, pose, 5);
    expect(recognizer.update(STEP, pose, SYNTHETIC_ASPECT).active).toBe('none');
  });

  it('保持姿态超过 holdEnter 后激活', () => {
    const recognizer = new GestureRecognizer();
    const pose = createSyntheticPose('up');

    feed(recognizer, pose, 8);
    expect(recognizer.update(STEP, pose, SYNTHETIC_ASPECT).active).toBe('up');
  });

  it('释放姿态超过 holdExit 后停止', () => {
    const recognizer = new GestureRecognizer();
    const pose = createSyntheticPose('left');
    const neutral = createSyntheticPose('neutral');

    feed(recognizer, pose, 10);
    expect(recognizer.update(STEP, pose, SYNTHETIC_ASPECT).active).toBe('left');

    feed(recognizer, neutral, 10);
    expect(recognizer.update(STEP, neutral, SYNTHETIC_ASPECT).active).toBe('left');

    feed(recognizer, neutral, 10);
    const released = recognizer.update(STEP, neutral, SYNTHETIC_ASPECT);
    expect(released.active).toBe('none');
    expect(released.intent.kind).toBe('none');
  });

  it('关键点丢失超过 lost 后强制停止', () => {
    const recognizer = new GestureRecognizer();
    const pose = createSyntheticPose('right');

    feed(recognizer, pose, 10);
    expect(recognizer.update(STEP, pose, SYNTHETIC_ASPECT).active).toBe('right');

    feed(recognizer, null, 10);
    expect(recognizer.update(STEP, null, SYNTHETIC_ASPECT).active).toBe('right');

    feed(recognizer, null, 6);
    expect(recognizer.update(STEP, null, SYNTHETIC_ASPECT).active).toBe('none');
  });
});
