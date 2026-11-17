import { describe, expect, it } from 'vitest';
import { HandFrame, POSE_INDEX, PoseFrame } from '../index';
import type { LandmarkLike } from '../types';

const makePose = (offset = 0): LandmarkLike[] =>
  Array.from({ length: 33 }, (_, i) => ({
    x: (i + 1 + offset) / 100,
    y: (i + 2 + offset) / 100,
    z: (i + 3 + offset) / 100,
    visibility: 0.75,
  }));

const makeHand = (offset = 0): LandmarkLike[] =>
  Array.from({ length: 21 }, (_, i) => ({
    x: (i + 1 + offset) / 100,
    y: (i + 2 + offset) / 100,
    z: (i + 3 + offset) / 100,
  }));

describe('PoseFrame', () => {
  it('converts coordinates as (x, -y, -z) and reports presence independently', () => {
    const frame = new PoseFrame();
    const data = makePose();
    expect(frame.update(data)).toBe(true);

    const p = frame.point(POSE_INDEX.LEFT_SHOULDER);
    expect(p).not.toBeNull();
    expect(p!.x).toBeCloseTo(0.12, 10);
    expect(p!.y).toBeCloseTo(-0.13, 10);
    expect(p!.z).toBeCloseTo(-0.14, 10);
    expect(frame.valid(POSE_INDEX.LEFT_SHOULDER)).toBe(true);
    expect(frame.presence(POSE_INDEX.LEFT_SHOULDER)).toBeCloseTo(0.75, 10);
    expect(frame.has(POSE_INDEX.LEFT_SHOULDER, 0.5)).toBe(true);
  });

  it('keeps a zero vector valid but treats NaN coordinates as invalid', () => {
    const frame = new PoseFrame();
    const data = makePose();
    data[5] = { x: 0, y: 0, z: 0, visibility: 1 };
    data[6] = { x: NaN, y: 1, z: 1, visibility: 1 };
    expect(frame.update(data)).toBe(true);

    expect(frame.valid(5)).toBe(true);
    expect(frame.point(5)).not.toBeNull();
    expect(frame.point(5)!.length()).toBe(0);

    expect(frame.valid(6)).toBe(false);
    expect(frame.point(6)).toBeNull();
    expect(frame.presence(6)).toBe(1);
    expect(frame.has(6, 0.5)).toBe(false);
  });

  it('handles missing landmarks and visibility thresholds', () => {
    const frame = new PoseFrame();
    const data = makePose();
    data[7] = null as unknown as LandmarkLike;
    data[8].visibility = 0.5;
    expect(frame.update(data)).toBe(true);

    expect(frame.valid(7)).toBe(false);
    expect(frame.point(7)).toBeNull();
    expect(frame.presence(7)).toBe(0);

    expect(frame.has(8, 0.5)).toBe(true);
    data[8].visibility = 0.49;
    expect(frame.update(data)).toBe(true);
    expect(frame.has(8, 0.5)).toBe(false);
  });

  it('returns false for short input without throwing', () => {
    const frame = new PoseFrame();
    expect(frame.update(null)).toBe(false);
    expect(frame.update(makePose().slice(0, 32))).toBe(false);
  });

  it('reuses the same point objects across updates', () => {
    const frame = new PoseFrame();
    expect(frame.update(makePose(0))).toBe(true);
    const p = frame.point(0);
    expect(frame.update(makePose(10))).toBe(true);
    expect(frame.point(0)).toBe(p);
    expect(frame.point(0)!.x).toBeCloseTo(0.11, 10);
  });
});

describe('HandFrame', () => {
  it('copies hand coordinates without visibility filtering', () => {
    const frame = new HandFrame();
    const data = makeHand();
    expect(frame.update(data)).toBe(true);

    const p = frame.point(9);
    expect(p.x).toBeCloseTo(0.1, 10);
    expect(p.y).toBeCloseTo(-0.11, 10);
    expect(p.z).toBeCloseTo(-0.12, 10);
  });

  it('copies NaN coordinates as-is', () => {
    const frame = new HandFrame();
    const data = makeHand();
    data[2].x = NaN;
    expect(frame.update(data)).toBe(true);
    expect(Number.isNaN(frame.point(2).x)).toBe(true);
  });

  it('returns false for short input and reuses point objects', () => {
    const frame = new HandFrame();
    expect(frame.update(null)).toBe(false);
    expect(frame.update(makeHand().slice(0, 20))).toBe(false);

    expect(frame.update(makeHand(0))).toBe(true);
    const p = frame.point(0);
    expect(frame.update(makeHand(10))).toBe(true);
    expect(frame.point(0)).toBe(p);
    expect(frame.point(0).x).toBeCloseTo(0.11, 10);
  });
});