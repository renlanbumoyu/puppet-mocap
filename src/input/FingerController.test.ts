import { describe, expect, it } from 'vitest';
import { FingerController, PALM_CONTROL, followPalmX, type FingerState, type HandSample } from './FingerController';

function hand(palmX = .5, handedness = 'Right', y = .5): HandSample['hands'][number] {
  return {
    landmarks: Array.from({ length: 21 }, () => ({ x: 1 - palmX, y, z: 0 })),
    handedness,
  };
}

function sample(id = 1, capturedAt = 100, hands = [hand()], aspect = 4 / 3): HandSample {
  return { id, capturedAt, aspect, hands };
}

function expectTracking(state: FingerState, palmX: number, targetX: number): void {
  expect(state.phase).toBe('tracking');
  expect(state.palmX).toBeCloseTo(palmX, 12);
  expect(state.targetX).toBeCloseTo(targetX, 12);
}

class Harness {
  readonly controller = new FingerController();
  now = 0;
  id = 0;
  last: HandSample | null = null;

  next(hands = [hand()], dt = 16, aspect = 4 / 3) {
    this.now += dt;
    this.last = sample(++this.id, this.now, hands, aspect);
    return this.controller.update(this.last, this.now);
  }
}

describe('absolute palm control', () => {
  it('exports the fixed constants and immediately targets an off-center first hand', () => {
    expect(PALM_CONTROL).toEqual({ halfRange: .2, stageRadius: 2.5, maxAgeMs: 250, response: 18, maxSpeed: 4.5 });
    const controller = new FingerController();
    expect(controller.state).toEqual({
      phase: 'waiting', palmX: null, targetX: 0, ageMs: Infinity, handedness: null,
      instruction: '请伸出一只手；手掌横移，画面中线对应舞台中心。',
    });
    expect(controller.update(null, 5000).phase).toBe('waiting');
    const state = controller.update(sample(0, 5000, [hand(.6)]), 5000);
    expectTracking(state, .6, 1.25);
    expect(state).toMatchObject({ ageMs: 0, handedness: 'Right' });
    expect(state.instruction).toBe('手掌小幅横移；画面中线对应舞台中心。');
  });

  it.each([
    [-.1, -2.5], [0, -2.5], [.2, -2.5], [.3, -2.5], [.4, -1.25],
    [.5, 0], [.6, 1.25], [.7, 2.5], [.8, 2.5], [1, 2.5], [1.1, 2.5],
  ])('maps mirrored x=%s directly to target=%s regardless of aspect or label', (palmX, targetX) => {
    for (const aspect of [.75, 1, 4 / 3, 16 / 9]) {
      for (const label of ['Left', 'Right', '', 'unknown', 'right']) {
        const raw = hand(palmX, label);
        expect(raw.landmarks[0].x).toBeCloseTo(1 - palmX);
        const state = new FingerController().update(sample(1, 100, [raw], aspect), 100);
        expectTracking(state, palmX, targetX);
        expect(state.handedness).toBe(label);
      }
    }
  });

  it('mirrors once and follows either direction without requiring a center-line crossing', () => {
    const h = new Harness();
    expectTracking(h.next([hand(.6)]), .6, 1.25);
    expectTracking(h.next([hand(.62, 'Left')]), .62, 1.5);
    expectTracking(h.next([hand(.61, 'Right')]), .61, 1.375);
    expectTracking(h.next([hand(.4, 'Left')]), .4, -1.25);
    expectTracking(h.next([hand(.42, 'Right')]), .42, -1);
  });

  it('equally averages only wrist and four palm bases without modifying input', () => {
    const raw = hand(.9);
    const indices = [0, 5, 9, 13, 17];
    indices.forEach((index, i) => { raw.landmarks[index].x = [.3, .4, .5, .6, .7][i]; });
    const input = sample(1, 100, [raw]);
    const copy = structuredClone(input);
    expectTracking(new FingerController().update(input, 100), .5, 0);
    expect(input).toEqual(copy);
    for (const index of indices) {
      const moved = structuredClone(raw);
      moved.landmarks[index].x -= .1;
      expectTracking(new FingerController().update(sample(1, 100, [moved]), 100), .52, .25);
    }
  });

  it('ignores fingertip-only bending but targets whole-palm translation immediately', () => {
    const h = new Harness();
    const raw = hand(.6);
    expectTracking(h.next([raw]), .6, 1.25);
    for (const index of [4, 8, 12, 16, 20]) {
      raw.landmarks[index] = { x: .05, y: .9, z: -.5 };
      expectTracking(h.next([raw]), .6, 1.25);
      raw.landmarks[index] = { x: .95, y: .1, z: .5 };
      expectTracking(h.next([raw]), .6, 1.25);
    }
    for (const point of raw.landmarks) point.x -= .04;
    expectTracking(h.next([raw]), .64, 1.75);
    for (const point of raw.landmarks) point.x += .04;
    expectTracking(h.next([raw]), .6, 1.25);
  });

  it('keeps a stationary off-center target across fresh, cached and null samples', () => {
    const h = new Harness();
    expectTracking(h.next([hand(.6)]), .6, 1.25);
    for (let i = 0; i < 100; i += 1) {
      expectTracking(h.next([hand(.6)]), .6, 1.25);
      expectTracking(h.controller.update(h.last, h.now + 1), .6, 1.25);
      expectTracking(h.controller.update(null, h.now + 2), .6, 1.25);
    }
  });

  it('maps tiny changes directly rather than accumulating a relative dead zone', () => {
    const h = new Harness();
    h.next([hand(.6)]);
    expectTracking(h.next([hand(.6005)]), .6005, 1.25625);
    expectTracking(h.next([hand(.6)]), .6, 1.25);
    expectTracking(h.next([hand(.5995)]), .5995, 1.24375);
  });

  it('returns independent snapshots containing only the absolute-control API', () => {
    const h = new Harness();
    const states = [h.controller.state, h.next(), h.next([])];
    h.controller.suspend();
    states.push(h.controller.state, h.next());
    h.controller.reset();
    states.push(h.controller.state);
    for (const state of states) {
      expect(Object.keys(state).sort()).toEqual([
        'ageMs', 'handedness', 'instruction', 'palmX', 'phase', 'targetX',
      ]);
      expect(state.instruction).not.toMatch(/校准|捏合|跳跃|倒计时|相对横滑|手停即停/);
    }
    expect('startCalibration' in h.controller).toBe(false);
    const returned = h.next([hand(.62)]);
    expectTracking(returned, .62, 1.5);
    expect(h.controller.state).toEqual(returned);
    returned.targetX = 99;
    returned.phase = 'lost';
    const snapshot = h.controller.state;
    snapshot.palmX = null;
    snapshot.targetX = -99;
    expectTracking(h.controller.state, .62, 1.5);
    expectTracking(h.controller.update(null, h.now + 1), .62, 1.5);
    expect(returned.targetX).toBe(99);
  });
});

describe('single-hand replacement and spatial selection', () => {
  it('immediately targets distant single-hand replacements and tolerates label jitter', () => {
    const h = new Harness();
    expectTracking(h.next([hand(.3, 'Right')]), .3, -2.5);
    expectTracking(h.next([hand(.7, 'Left')]), .7, 2.5);
    for (const label of ['Right', 'Left', '', 'unknown', 'right']) {
      const state = h.next([hand(.6, label)]);
      expectTracking(state, .6, 1.25);
      expect(state.handedness).toBe(label);
    }
  });

  it('never rebases a single hand after changes in y or aspect', () => {
    const h = new Harness();
    expectTracking(h.next([hand(.4, 'Right', .2)]), .4, -1.25);
    expectTracking(h.next([hand(.6, 'Right', .8)], 16, 2), .6, 1.25);
    expectTracking(h.next([hand(.6, 'Left', .1)], 16, .75), .6, 1.25);
    expectTracking(h.next([hand(.44)], 16, 16 / 9), .44, -.75);
  });

  it('initially asks for one hand, then targets the very next single-hand frame', () => {
    const h = new Harness();
    for (let i = 0; i < 3; i += 1) {
      expect(h.next([hand(.3), hand(.7, 'Left')])).toMatchObject({
        phase: 'waiting', palmX: null, targetX: 0, handedness: null,
        instruction: '请只保留一只手；手掌横移，画面中线对应舞台中心。',
      });
    }
    expectTracking(h.next([hand(.7, 'Left')]), .7, 2.5);
  });

  it('selects the nearest palm regardless of array order or swapped labels', () => {
    const h = new Harness();
    h.next([hand(.6)]);
    for (let i = 0; i < 6; i += 1) {
      const original = hand(.61, i % 2 ? 'Left' : 'Right');
      const other = hand(.2, original.handedness === 'Left' ? 'Right' : 'Left');
      const state = h.next(i % 2 ? [original, other] : [other, original]);
      expectTracking(state, .61, 1.375);
      expect(state.handedness).toBe(original.handedness);
    }
  });

  it('uses equally averaged palm y as well as x for spatial identity', () => {
    const h = new Harness();
    const raw = hand(.6, 'Right', .9);
    [0, 5, 9, 13, 17].forEach((index, i) => { raw.landmarks[index].y = [.1, .2, .3, .4, .5][i]; });
    h.next([raw]);
    const state = h.next([hand(.6, 'Right', .9), hand(.61, 'Left', .31)]);
    expectTracking(state, .61, 1.375);
    expect(state.handedness).toBe('Left');
  });

  it('scales horizontal spatial-match distance by the current aspect only', () => {
    for (const aspect of [1, 2]) {
      const h = new Harness();
      const { targetX } = h.next([hand(.4)]);
      const state = h.next([hand(.55), hand(.9)], 16, aspect);
      if (aspect === 1) expectTracking(state, .55, .625);
      else expect(state).toMatchObject({ phase: 'lost', palmX: null, handedness: null, targetX });
    }
  });

  it.each([
    { name: 'equal-distance palms', hands: [hand(.57), hand(.63, 'Left')] },
    { name: 'overlapping palms', hands: [hand(.6), hand(.61, 'Left')] },
    { name: 'only distant palms', hands: [hand(.1), hand(.15, 'Left')] },
  ])('loses identity for $name, retains the target and reacquires absolutely', ({ hands }) => {
    const h = new Harness();
    const { targetX } = h.next([hand(.6)]);
    expect(h.next(hands)).toMatchObject({ phase: 'lost', palmX: null, targetX, handedness: null });
    expect(h.controller.update(h.last, h.now + 1)).toMatchObject({ phase: 'lost', targetX });
    // A clear pair cannot resurrect the discarded identity.
    expect(h.next([hand(.6), hand(.2)])).toMatchObject({ phase: 'lost', targetX });
    expectTracking(h.next([hand(.4, 'Left')]), .4, -1.25);
  });

  it('does not associate multiple hands using a stale palm after a capture gap', () => {
    const h = new Harness();
    const { targetX } = h.next([hand(.6)]);
    expect(h.next([hand(.6), hand(.2)], 1000)).toMatchObject({ phase: 'lost', targetX });
    expectTracking(h.next([hand(.2)]), .2, -2.5);
    expectTracking(h.next([hand(.6, 'Left')], 10000), .6, 1.25);
  });
});

describe('freshness, validation and lifecycle', () => {
  it.each([false, true])('expires strictly after 250ms with repeated sample=%s', repeated => {
    const h = new Harness();
    const { targetX } = h.next([hand(.6)]);
    const input = repeated ? h.last : null;
    expect(h.controller.update(input, h.now + 250)).toMatchObject({ phase: 'tracking', ageMs: 250, targetX });
    expect(h.controller.update(input, h.now + 251)).toMatchObject({
      phase: 'lost', ageMs: 251, palmX: null, targetX, handedness: null,
    });
    expect(h.controller.update(h.last, h.now + 252)).toMatchObject({ phase: 'lost', targetX });
    expectTracking(h.next([hand(.4, 'Left')], 300), .4, -1.25);
  });

  it('uses capture time rather than arrival time and accepts the exact age boundary', () => {
    const controller = new FingerController();
    const first = controller.update(sample(1, 0, [hand(.6)]), 250);
    expectTracking(first, .6, 1.25);
    expect(first.ageMs).toBe(250);
    expect(controller.update(sample(2, 1, [hand(.4)]), 252)).toMatchObject({
      phase: 'lost', ageMs: 251, palmX: null, handedness: null, targetX: first.targetX,
    });
    const recovered = controller.update(sample(3, 252, [hand(.4)]), 252);
    expectTracking(recovered, .4, -1.25);
    expect(recovered.ageMs).toBe(0);
  });

  it('loses on an empty frame without clearing the target and reacquires nearby absolutely', () => {
    const h = new Harness();
    const { targetX } = h.next([hand(.65)]);
    expect(h.next([], 1)).toMatchObject({ phase: 'lost', ageMs: 0, palmX: null, targetX, handedness: null });
    expectTracking(h.next([hand(.66, 'Left')], 1), .66, 2);
    expect(new Harness().next([])).toMatchObject({ phase: 'lost', targetX: 0 });
  });

  it.each([0, -1, NaN, Infinity, -Infinity])('rejects aspect=%s even on an otherwise valid frame', aspect => {
    const h = new Harness();
    const { targetX } = h.next([hand(.6)]);
    expect(h.controller.update(sample(2, 17, [hand()], aspect), 17)).toMatchObject({
      phase: 'lost', palmX: null, handedness: null, targetX,
    });
    expectTracking(h.controller.update(sample(3, 18, [hand(.4)]), 18), .4, -1.25);
  });

  it.each([0, 20, 22])('requires exactly 21 points rather than %s', count => {
    const raw = hand();
    raw.landmarks = Array.from({ length: count }, () => ({ x: .5, y: .5, z: 0 }));
    const h = new Harness();
    const { targetX } = h.next([hand(.6)]);
    expect(h.next([raw])).toMatchObject({ phase: 'lost', palmX: null, handedness: null, targetX });
  });

  it.each(['x', 'y', 'z'] as const)('validates finite %s on all 21 points, including unused fingertips', coordinate => {
    for (let index = 0; index < 21; index += 1) {
      for (const value of [NaN, Infinity, -Infinity]) {
        const h = new Harness();
        const { targetX } = h.next([hand(.6)]);
        const raw = hand();
        raw.landmarks[index][coordinate] = value;
        expect(h.next([raw], 1)).toMatchObject({ phase: 'lost', palmX: null, handedness: null, targetX });
        expectTracking(h.next([hand(.4)]), .4, -1.25);
      }
    }
  });

  it('rejects sparse/malformed arrays and missing coordinates without throwing', () => {
    const sparsePoints = hand();
    delete sparsePoints.landmarks[8];
    const sparseHands = [hand()];
    delete sparseHands[0];
    const missingZ = hand();
    Reflect.deleteProperty(missingZ.landmarks[20], 'z');
    const malformed: unknown[] = [
      [sparsePoints], sparseHands, [missingZ], null, [null],
      [{ landmarks: null, handedness: 'Right' }],
      [{ landmarks: hand().landmarks, handedness: null }],
    ];
    for (const hands of malformed) {
      const controller = new FingerController();
      const { targetX } = controller.update(sample(1, 100, [hand(.6)]), 100);
      const input = { ...sample(2, 101), hands } as HandSample;
      expect(controller.update(input, 101)).toMatchObject({ phase: 'lost', palmX: null, handedness: null, targetX });
    }
  });

  it('loses identity rather than silently ignoring a malformed second hand', () => {
    const h = new Harness();
    const { targetX } = h.next([hand(.6)]);
    const bad = hand(.2);
    bad.landmarks[20].z = NaN;
    expect(h.next([hand(.6), bad])).toMatchObject({ phase: 'lost', palmX: null, handedness: null, targetX });
    expect(h.next([hand(.6), hand(.2)])).toMatchObject({ phase: 'lost', targetX });
  });

  it('does not impose palm-width or fingertip-in-frame gesture restrictions', () => {
    const raw = hand(.6);
    raw.landmarks[8] = { x: -1, y: 2, z: 3 };
    expectTracking(new FingerController().update(sample(1, 100, [raw]), 100), .6, 1.25);
  });

  it.each([-1, .5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid sample ID %s', id => {
    const controller = new FingerController();
    const { targetX } = controller.update(sample(1, 100, [hand(.6)]), 100);
    expect(controller.update(sample(id, 101), 101)).toMatchObject({ phase: 'lost', palmX: null, handedness: null, targetX });
    expectTracking(controller.update(sample(2, 102, [hand(.4)]), 102), .4, -1.25);
  });

  it.each([-1, NaN, Infinity, -Infinity, 101, 100, 99])('rejects invalid or non-advancing capture time %s', capturedAt => {
    const controller = new FingerController();
    const { targetX } = controller.update(sample(1, 100, [hand(.6)]), 100);
    expect(controller.update(sample(2, capturedAt), 100)).toMatchObject({ phase: 'lost', palmX: null, handedness: null, targetX });
    expectTracking(controller.update(sample(3, 102, [hand(.4)]), 102), .4, -1.25);
  });

  it.each([-1, NaN, Infinity, -Infinity, 99])('rejects invalid now=%s and clears the hand but retains the target', now => {
    const controller = new FingerController();
    const { targetX } = controller.update(sample(1, 100, [hand(.6)]), 100);
    expect(controller.update(null, now)).toMatchObject({ phase: 'lost', palmX: null, handedness: null, ageMs: Infinity, targetX });
    expectTracking(controller.update(sample(2, 101, [hand(.4)]), 101), .4, -1.25);
  });

  it('cannot refresh capture age or change the target with duplicate/out-of-order IDs', () => {
    const controller = new FingerController();
    const { targetX } = controller.update(sample(10, 100, [hand(.6)]), 100);
    for (const id of [10, 9, 0]) {
      const state = controller.update(sample(id, 200, [hand(.3)]), 200);
      expect(state).toMatchObject({ phase: 'tracking', ageMs: 100, targetX });
      expect(state.palmX).toBeCloseTo(.6);
    }
    expect(controller.update(sample(10, 351), 351)).toMatchObject({ phase: 'lost', ageMs: 251, targetX });
    expectTracking(controller.update(sample(11, 352, [hand(.4)]), 352), .4, -1.25);
  });

  it('consumes rejected IDs and never lowers or poisons the capture watermark', () => {
    const controller = new FingerController();
    controller.update(sample(10, 100), 100);
    expect(controller.update(sample(11, 200), 101).phase).toBe('lost');
    expect(controller.update(sample(11, 200), 200).phase).toBe('lost');
    expect(controller.update(sample(12, 99), 200).phase).toBe('lost');
    expect(controller.update(sample(13, 100), 200).phase).toBe('lost');
    expect(controller.update(sample(14, 150), 200)).toMatchObject({ phase: 'tracking', ageMs: 50 });
    const bad = hand();
    bad.landmarks[0].x = NaN;
    expect(controller.update(sample(15, 201, [bad]), 201).phase).toBe('lost');
    expect(controller.update(sample(15, 202), 202).phase).toBe('lost');
    expect(controller.update(sample(16, 201), 202).phase).toBe('lost');
    expectTracking(controller.update(sample(17, 202, [hand(.6)]), 202), .6, 1.25);
  });

  it('suspend resets state and identity but retains both watermarks until a fresh frame', () => {
    const h = new Harness();
    h.next([hand(.7)]);
    h.controller.suspend();
    expect(h.controller.state).toEqual({
      phase: 'waiting', palmX: null, targetX: 0, ageMs: Infinity, handedness: null,
      instruction: '已暂停；恢复后伸出一只手，手掌横移。',
    });
    expect(h.controller.update(h.last, h.now + 1)).toMatchObject({ phase: 'waiting', targetX: 0 });
    expect(h.next([hand(.7), hand(.2)], 2).phase).toBe('waiting');
    expectTracking(h.next([hand(.4, 'Left')], 10000), .4, -1.25);
    h.controller.suspend();
    expect(h.controller.update(sample(++h.id, h.now), h.now + 1)).toMatchObject({ phase: 'lost', targetX: 0 });
    expectTracking(h.next([hand(.6)], 2), .6, 1.25);
  });

  it('reset clears watermarks as well as state for a new input session', () => {
    const controller = new FingerController();
    const initial = controller.state;
    controller.update(sample(999, 1000, [hand(.7)]), 1000);
    controller.reset();
    expect(controller.state).toEqual(initial);
    expectTracking(controller.update(sample(0, 0, [hand(.6, 'Left')]), 0), .6, 1.25);
  });
});

describe('capture timing and render independence', () => {
  it.each([1, 1000 / 60, 1000 / 30, 1000 / 15, 100, 200, 250, 1000])('sets the full target after a %sms capture interval', dt => {
    const h = new Harness();
    h.next([hand(.5)]);
    expectTracking(h.next([hand(.65)], dt), .65, 1.875);
  });

  it('does not depend on polling or delivery delay when computing absolute targets', () => {
    const controller = new FingerController();
    expectTracking(controller.update(sample(1, 100, [hand(.4)]), 100), .4, -1.25);
    expectTracking(controller.update(null, 150), .4, -1.25);
    expectTracking(controller.update(sample(2, 110, [hand(.6)]), 200), .6, 1.25);
    expectTracking(controller.update(sample(3, 130, [hand(.5)]), 200), .5, 0);
  });

  const rates = [15, 30, 60].flatMap(detectionHz =>
    [30, 60, 120].map(renderHz => ({ detectionHz, renderHz })));
  it.each(rates)('follows a stationary target at $detectionHz Hz detection / $renderHz Hz rendering', ({ detectionHz, renderHz }) => {
    for (const cached of [false, true]) {
      const controller = new FingerController();
      let position = 0;
      let previousId = -1;
      for (let tick = 0; tick <= 240; tick += 120 / renderHz) {
        const detection = Math.floor(tick / (120 / detectionHz));
        const capturedTick = detection * (120 / detectionHz);
        const input = sample(detection, capturedTick * 1000 / 120, [hand(.6)]);
        const state = controller.update(cached || input.id !== previousId ? input : null, tick * 1000 / 120);
        expectTracking(state, .6, 1.25);
        if (tick > 0) {
          const next = followPalmX(position, state.targetX, 1 / renderHz);
          expect(next).toBeGreaterThanOrEqual(position);
          expect(next).toBeLessThanOrEqual(state.targetX);
          expect(next - position).toBeLessThanOrEqual(4.5 / renderHz + 1e-12);
          position = next;
        }
        previousId = input.id;
      }
      expect(position).toBeCloseTo(1.25, 10);
    }
  });
});

describe('followPalmX', () => {
  it('uses the specified exponential response below the speed cap', () => {
    for (const dt of [.001, 1 / 120, 1 / 60, .05, .1]) {
      const factor = 1 - Math.exp(-18 * dt);
      expect(followPalmX(.5, .6, dt)).toBeCloseTo(.5 + .1 * factor, 14);
      expect(followPalmX(.5, .4, dt)).toBeCloseTo(.5 - .1 * factor, 14);
    }
  });

  it.each([-1, 1])('caps speed to 4.5 world units per second in direction %s', direction => {
    for (const dt of [1 / 240, 1 / 120, 1 / 60, 1 / 15, .1]) {
      expect(followPalmX(0, direction * 2.5, dt)).toBeCloseTo(direction * 4.5 * dt, 14);
    }
  });

  it.each([.1, .2, 1, 100, Number.MAX_VALUE])('caps dt=%s to 100ms for both speed and exponential response', dt => {
    expect(followPalmX(0, 2.5, dt)).toBeCloseTo(.45, 14);
    expect(followPalmX(.5, .6, dt)).toBe(followPalmX(.5, .6, .1));
  });

  it('stays stationary at the target and approaches without overshooting in either direction', () => {
    for (const start of [-2.5, -1, 0, 1, 2.5]) {
      expect(followPalmX(start, start, .1)).toBe(start);
      for (const target of [-2.5, -1, 0, 1, 2.5]) {
        let current = start;
        for (let frame = 0; frame < 240; frame += 1) {
          const next = followPalmX(current, target, 1 / 60);
          expect(next).toBeGreaterThanOrEqual(Math.min(current, target));
          expect(next).toBeLessThanOrEqual(Math.max(current, target));
          current = next;
        }
        expect(current).toBeCloseTo(target, 10);
      }
    }
  });

  it.each([15, 30, 60, 120, 240])('has the same uncapped exponential rate at %s render fps', fps => {
    let position = .4;
    for (let frame = 0; frame < fps; frame += 1) position = followPalmX(position, .5, 1 / fps);
    expect(position).toBeCloseTo(.5 - .1 * Math.exp(-18), 14);
  });

  it.each([-1, 1])('clamps stage boundary %s and reverses toward a new absolute target', direction => {
    let position = direction * 2.49;
    for (let frame = 0; frame < 10; frame += 1) {
      position = followPalmX(position, direction * 100, .1);
      expect(position).toBe(direction * 2.5);
    }
    expect(followPalmX(position, -direction * 2.5, .1)).toBeCloseTo(direction * 2.05, 14);
    expect(followPalmX(direction * 100, 0, .1)).toBe(direction * 2.5);
  });

  it('does not clamp a finite target before computing the speed-limited movement', () => {
    expect(followPalmX(2.4, 100, .01)).toBeCloseTo(2.445, 14);
    expect(followPalmX(-2.4, -100, .01)).toBeCloseTo(-2.445, 14);
  });

  it.each([0, -1, NaN, Infinity, -Infinity])('holds and bounds position for invalid/nonpositive dt=%s', dt => {
    expect(followPalmX(.6, 2, dt)).toBe(.6);
    expect(followPalmX(100, 0, dt)).toBe(2.5);
    expect(followPalmX(-100, 0, dt)).toBe(-2.5);
    expect(followPalmX(NaN, 2, dt)).toBe(0);
  });

  it.each([NaN, Infinity, -Infinity])('handles non-finite current or target=%s safely', value => {
    expect(followPalmX(.6, value, .1)).toBe(.6);
    expect(followPalmX(100, value, .1)).toBe(2.5);
    expect(followPalmX(-100, value, .1)).toBe(-2.5);
    expect(followPalmX(value, value, .1)).toBe(0);
    expect(followPalmX(value, 0, .1)).toBe(0);
    expect(followPalmX(value, .1, .1)).toBeCloseTo(.1 * (1 - Math.exp(-1.8)), 14);
    expect(followPalmX(value, 2.5, .1)).toBeCloseTo(.45, 14);
  });
});
