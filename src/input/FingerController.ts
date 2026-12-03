import type { LandmarkLike } from '../ik';

export interface HandSample {
  /** Monotonically increasing ID of a detection result, not a render frame. */
  id: number;
  /** Capture time in the same performance.now() time domain as update's now. */
  capturedAt: number;
  aspect: number;
  hands: Array<{ landmarks: LandmarkLike[]; handedness: string }>;
}

export const PALM_CONTROL = {
  halfRange: .2,
  stageRadius: 2.5,
  maxAgeMs: 250,
  response: 18,
  maxSpeed: 4.5,
} as const;

export interface FingerState {
  phase: 'waiting' | 'tracking' | 'lost';
  instruction: string;
  palmX: number | null;
  /** Absolute world-space target; follow only while tracking. */
  targetX: number;
  ageMs: number;
  handedness: string | null;
}

interface Palm {
  x: number;
  y: number;
  handedness: string;
}

const PALM_INDICES = [0, 5, 9, 13, 17] as const;
// Image-height units: do not guess identity across a large move or near-overlap.
const MATCH_RADIUS = .25;
const MATCH_MARGIN = .04;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function initialState(): FingerState {
  return {
    phase: 'waiting',
    instruction: '请伸出一只手；手掌横移，画面中线对应舞台中心。',
    palmX: null,
    targetX: 0,
    ageMs: Infinity,
    handedness: null,
  };
}

function readPalm(hand: HandSample['hands'][number]): Palm | null {
  if (!hand || typeof hand.handedness !== 'string'
    || !Array.isArray(hand.landmarks) || hand.landmarks.length !== 21) return null;
  for (const point of hand.landmarks) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)
      || !Number.isFinite(point.z)) return null;
  }
  let x = 0;
  let y = 0;
  for (const index of PALM_INDICES) {
    x += hand.landmarks[index].x / PALM_INDICES.length;
    y += hand.landmarks[index].y / PALM_INDICES.length;
  }
  // The label is metadata only. Preview mirroring alone determines direction.
  return { x: 1 - x, y, handedness: hand.handedness };
}

/** Smoothly follow an absolute target with bounded speed and render-frame time. */
export function followPalmX(current: number, target: number, dt: number): number {
  const position = Number.isFinite(current) ? current : 0;
  const { stageRadius, response, maxSpeed } = PALM_CONTROL;
  if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(target)) {
    return clamp(position, -stageRadius, stageRadius);
  }
  const step = Math.min(dt, .1);
  const delta = (target - position) * (1 - Math.exp(-response * step));
  const movement = clamp(delta, -maxSpeed * step, maxSpeed * step);
  return clamp(position + movement, -stageRadius, stageRadius);
}

export class FingerController {
  private current = initialState();
  private lastId: number | null = null;
  private lastCapturedAt: number | null = null;
  private tracked: Palm | null = null;

  get state(): FingerState { return { ...this.current }; }

  /** Poll once per render; cached/null samples check freshness without changing the target. */
  update(sample: HandSample | null, now: number): FingerState {
    if (!Number.isFinite(now) || now < 0
      || (this.lastCapturedAt !== null && now < this.lastCapturedAt)) {
      this.current.ageMs = Infinity;
      this.lose('画面时钟异常，请等待新画面。');
      return this.state;
    }
    this.current.ageMs = this.lastCapturedAt === null ? Infinity : now - this.lastCapturedAt;
    if (this.lastCapturedAt !== null && this.current.ageMs > PALM_CONTROL.maxAgeMs) {
      this.lose('手部画面已过期，请将一只手移回画面。');
    }
    if (sample === null) return this.state;

    if (!Number.isSafeInteger(sample.id) || sample.id < 0) {
      this.lose('手部采样序号无效，请等待新画面。');
      return this.state;
    }
    // Replays cannot change the target, refresh capture age or resume after a pause.
    if (this.lastId !== null && sample.id <= this.lastId) return this.state;
    this.lastId = sample.id;
    // Consume rejected IDs, but never let a bad timestamp move the capture watermark.
    if (!Number.isFinite(sample.capturedAt) || sample.capturedAt < 0 || sample.capturedAt > now
      || (this.lastCapturedAt !== null && sample.capturedAt <= this.lastCapturedAt)) {
      this.lose('手部采样时间无效，请等待新画面。');
      return this.state;
    }
    this.lastCapturedAt = sample.capturedAt;
    this.current.ageMs = now - sample.capturedAt;
    if (this.current.ageMs > PALM_CONTROL.maxAgeMs) {
      this.lose('手部画面已过期，请将一只手移回画面。');
      return this.state;
    }
    if (!Number.isFinite(sample.aspect) || sample.aspect <= 0 || !Array.isArray(sample.hands)) {
      this.lose('手部画面无效，请等待新画面。');
      return this.state;
    }
    if (sample.hands.length === 0) {
      this.lose('未看到手掌，请将一只手移回画面。');
      return this.state;
    }
    const palms: Palm[] = [];
    for (const hand of sample.hands) {
      const palm = readPalm(hand);
      if (!palm) {
        this.lose('手部关键点无效，请让整只手入镜。');
        return this.state;
      }
      palms.push(palm);
    }
    const selected = this.selectPalm(palms, sample.aspect);
    if (!selected) {
      if (this.current.phase === 'waiting') {
        this.current.instruction = '请只保留一只手；手掌横移，画面中线对应舞台中心。';
      } else {
        this.lose('两手位置不明确，请只保留一只手。');
      }
      return this.state;
    }
    this.tracked = selected;
    this.current = {
      phase: 'tracking',
      instruction: '手掌小幅横移；画面中线对应舞台中心。',
      palmX: selected.x,
      targetX: clamp((selected.x - .5) / PALM_CONTROL.halfRange, -1, 1) * PALM_CONTROL.stageRadius,
      ageMs: this.current.ageMs,
      handedness: selected.handedness,
    };
    return this.state;
  }

  suspend(): void {
    // Keep watermarks so the caller's cached detection cannot restart tracking.
    this.tracked = null;
    this.current = { ...initialState(), instruction: '已暂停；恢复后伸出一只手，手掌横移。' };
  }

  reset(): void {
    this.current = initialState();
    this.lastId = null;
    this.lastCapturedAt = null;
    this.tracked = null;
  }

  private selectPalm(palms: Palm[], aspect: number): Palm | null {
    // Any fresh single hand may take over, regardless of label or previous location.
    if (palms.length === 1) return palms[0];
    const previous = this.tracked;
    if (!previous) return null;
    const nearest = palms.map(palm => ({
      palm,
      distance: Math.hypot((palm.x - previous.x) * aspect, palm.y - previous.y),
    })).sort((a, b) => a.distance - b.distance);
    if (nearest[0].distance > MATCH_RADIUS
      || nearest[1].distance - nearest[0].distance <= MATCH_MARGIN) return null;
    return nearest[0].palm;
  }

  private lose(instruction: string): void {
    this.tracked = null;
    this.current.phase = 'lost';
    this.current.instruction = instruction;
    this.current.palmX = null;
    this.current.handedness = null;
  }
}
