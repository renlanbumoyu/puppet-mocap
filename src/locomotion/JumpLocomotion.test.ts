import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { JUMP_TUNING, JumpLocomotion } from './JumpLocomotion';

const LAUNCH_SPEED = Math.sqrt(17);
const APEX_TIME = LAUNCH_SPEED / 10;
const FLIGHT_TIME = 2 * APEX_TIME;

function makeLocomotion(): { root: THREE.Object3D; locomotion: JumpLocomotion } {
  const root = new THREE.Object3D();
  return { root, locomotion: new JumpLocomotion(root) };
}

function advance(locomotion: JumpLocomotion, seconds: number, axisX = 0, hz = 120, jumpPressed = false): void {
  const frames = Math.floor(seconds * hz);
  for (let i = 0; i < frames; i++) {
    locomotion.update(1 / hz, { axisX, jumpPressed: jumpPressed && i === 0 });
  }
  const remainder = seconds - frames / hz;
  if (remainder > 1e-12) locomotion.update(remainder, { axisX, jumpPressed: jumpPressed && frames === 0 });
}

function expectSameState(actual: JumpLocomotion, expected: JumpLocomotion): void {
  for (const key of ['x', 'y', 'vx', 'vy'] as const) expect(actual.state[key], key).toBeCloseTo(expected.state[key], 10);
  for (const key of ['grounded', 'jumps', 'landings'] as const) expect(actual.state[key], key).toBe(expected.state[key]);
}

describe('JumpLocomotion', () => {
  it('exports the fixed practice tuning', () => {
    expect(JUMP_TUNING).toEqual({
      radius: 2.5,
      baseY: 0.05,
      speed: 2.4,
      acceleration: 8,
      braking: 12,
      gravity: 10,
      jumpHeight: 0.85,
      buffer: 0.12,
    });
  });

  it('starts at the absolute practice origin and exposes a detached state snapshot', () => {
    const root = new THREE.Object3D();
    root.position.set(4, NaN, -3);
    const locomotion = new JumpLocomotion(root);
    expect(root.position.toArray()).toEqual([0, 0.05, 0]);
    expect(locomotion.state).toEqual({ x: 0, y: 0.05, vx: 0, vy: 0, grounded: true, jumps: 0, landings: 0 });
    const snapshot = locomotion.state;
    snapshot.vx = 100;
    snapshot.y = 100;
    advance(locomotion, 2);
    expect(locomotion.state.vx).toBe(0);
    expect(locomotion.state.y).toBe(0.05);
    expect(locomotion.state.landings).toBe(0);
  });

  it.each([-1, 1])('accelerates with the exact speed cap in direction %s', (axisX) => {
    const { root, locomotion } = makeLocomotion();
    locomotion.update(0.1, { axisX, jumpPressed: false });
    expect(locomotion.state.vx).toBeCloseTo(axisX * 0.8, 12);
    expect(root.position.x).toBeCloseTo(axisX * 0.04, 12);
    advance(locomotion, 0.2, axisX);
    expect(locomotion.state.vx).toBe(axisX * 2.4);
    expect(root.position.x).toBeCloseTo(axisX * 0.36, 12);
    advance(locomotion, 0.2, axisX);
    expect(root.position.x).toBeCloseTo(axisX * 0.84, 12);
    expect(root.position.y).toBe(0.05);
    expect(root.position.z).toBe(0);
  });

  it('supports analog input and brakes to rest without overshoot', () => {
    const { locomotion } = makeLocomotion();
    advance(locomotion, 0.3, 0.5);
    expect(locomotion.state.vx).toBe(1.2);
    expect(locomotion.state.x).toBeCloseTo(0.27, 12);
    advance(locomotion, 0.3, 1);
    const releasedAt = locomotion.state.x;
    advance(locomotion, 0.1);
    expect(locomotion.state.vx).toBeCloseTo(1.2, 12);
    expect(locomotion.state.x - releasedAt).toBeCloseTo(0.18, 12);
    advance(locomotion, 0.1);
    expect(locomotion.state.vx).toBeCloseTo(0, 12);
    expect(locomotion.state.x - releasedAt).toBeCloseTo(0.24, 12);
    const stoppedAt = locomotion.state.x;
    advance(locomotion, 1);
    expect(locomotion.state.vx).toBe(0);
    expect(locomotion.state.x).toBeCloseTo(stoppedAt, 12);
  });

  it('reverses by accelerating through zero instead of snapping velocity', () => {
    const { locomotion } = makeLocomotion();
    advance(locomotion, 0.3, 1);
    advance(locomotion, 0.3, -1);
    expect(locomotion.state.vx).toBeCloseTo(0, 12);
    expect(locomotion.state.x).toBeCloseTo(0.72, 12);
    advance(locomotion, 0.3, -1);
    expect(locomotion.state.vx).toBe(-2.4);
    expect(locomotion.state.x).toBeCloseTo(0.36, 12);
  });

  it.each([-1, 1])('clears outward velocity at boundary %s and immediately permits reversal', (direction) => {
    const { root, locomotion } = makeLocomotion();
    advance(locomotion, 2, direction);
    expect(root.position.x).toBe(direction * 2.5);
    expect(locomotion.state.vx).toBe(0);
    advance(locomotion, 0.5, direction);
    expect(root.position.x).toBe(direction * 2.5);
    expect(locomotion.state.vx).toBe(0);
    locomotion.update(0.01, { axisX: -direction, jumpPressed: false });
    expect(root.position.x).toBeCloseTo(direction * (2.5 - 0.0004), 12);
    expect(locomotion.state.vx).toBeCloseTo(-direction * 0.08, 12);
  });

  it('resolves a wall collision during reversal at its actual contact time', () => {
    const coarse = makeLocomotion().locomotion;
    const fine = makeLocomotion().locomotion;
    for (const locomotion of [coarse, fine]) advance(locomotion, 1.1875, 1);
    expect(coarse.state.x).toBeCloseTo(2.49, 12);
    coarse.update(0.1, { axisX: -1, jumpPressed: false });
    advance(fine, 0.1, -1, 144);
    expectSameState(coarse, fine);
    expect(coarse.state.x).toBeLessThan(2.49);
    expect(coarse.state.vx).toBeLessThan(0);
  });

  it.each([-1, 0, 1])('jumps from center/boundary %s to height .85 and lands at the analytic flight time', (direction) => {
    const { root, locomotion } = makeLocomotion();
    if (direction !== 0) advance(locomotion, 2, direction);
    advance(locomotion, APEX_TIME, direction, 120, true);
    expect(root.position.x).toBe(direction * 2.5);
    expect(root.position.y).toBeCloseTo(0.9, 12);
    expect(locomotion.state.vy).toBeCloseTo(0, 12);
    expect(locomotion.state.grounded).toBe(false);
    expect(locomotion.state.jumps).toBe(1);
    expect(locomotion.state.landings).toBe(0);
    expect(FLIGHT_TIME).toBeCloseTo(0.8246211251, 10);
    advance(locomotion, APEX_TIME - 0.0001, direction);
    expect(locomotion.state.grounded).toBe(false);
    expect(root.position.y).toBeGreaterThan(0.05);
    locomotion.update(0.0001, { axisX: direction, jumpPressed: false });
    expect(root.position.y).toBe(0.05);
    expect(locomotion.state.vy).toBe(0);
    expect(locomotion.state.grounded).toBe(true);
    expect(locomotion.state.landings).toBe(1);
    advance(locomotion, 2, direction);
    expect(locomotion.state.jumps).toBe(1);
    expect(locomotion.state.landings).toBe(1);
  });

  it('moves horizontally and jumps independently in the same update', () => {
    const jumping = makeLocomotion().locomotion;
    const walking = makeLocomotion().locomotion;
    advance(jumping, APEX_TIME, 1, 60, true);
    advance(walking, APEX_TIME, 1, 60);
    expect(jumping.state.x).toBeGreaterThan(0);
    expect(jumping.state.x).toBe(walking.state.x);
    expect(jumping.state.vx).toBe(walking.state.vx);
    expect(jumping.state.y).toBeCloseTo(0.9, 12);
    expect(walking.state.y).toBe(0.05);
    advance(jumping, 0.2, 0);
    expect(jumping.state.vx).toBeCloseTo(0, 12);
    expect(jumping.state.grounded).toBe(false);
  });

  it.each([0.119, 0.12, 0.121, 0.2])('uses a fresh air edge only if landing is within its .12s buffer: %ss', (untilLanding) => {
    const { locomotion } = makeLocomotion();
    advance(locomotion, FLIGHT_TIME - untilLanding, 0, 120, true);
    locomotion.update(0.08, { axisX: 0, jumpPressed: true });
    expect(locomotion.state.jumps).toBe(1);
    expect(locomotion.state.landings).toBe(0);
    advance(locomotion, untilLanding - 0.08 + 0.06, 0, 10);
    const buffered = untilLanding <= 0.12;
    expect(locomotion.state.jumps).toBe(buffered ? 2 : 1);
    expect(locomotion.state.landings).toBe(1);
    expect(locomotion.state.grounded).toBe(!buffered);
    expect(locomotion.state.y).toBeCloseTo(buffered ? 0.05 + LAUNCH_SPEED * 0.06 - 5 * 0.06 ** 2 : 0.05, 12);
    expect(locomotion.state.vy).toBeCloseTo(buffered ? LAUNCH_SPEED - 0.6 : 0, 12);
    advance(locomotion, 2);
    expect(locomotion.state.jumps).toBe(buffered ? 2 : 1);
    expect(locomotion.state.landings).toBe(buffered ? 2 : 1);
  });

  it('accepts another fresh edge after an earlier air buffer expires', () => {
    const { locomotion } = makeLocomotion();
    advance(locomotion, 0.2, 0, 120, true);
    locomotion.update(0.01, { axisX: 0, jumpPressed: true });
    advance(locomotion, FLIGHT_TIME - 0.21 - 0.05);
    locomotion.update(0.1, { axisX: 0, jumpPressed: true });
    expect(locomotion.state.jumps).toBe(2);
    expect(locomotion.state.landings).toBe(1);
    expect(locomotion.state.y).toBeGreaterThan(0.05);
  });

  it('hold clears horizontal speed and pending jump without moving or cancelling the airborne arc', () => {
    const { root, locomotion } = makeLocomotion();
    advance(locomotion, 0.72, 1, 120, true);
    locomotion.update(0.01, { axisX: 1, jumpPressed: true });
    const before = locomotion.state;
    const position = root.position.clone();
    locomotion.hold();
    locomotion.hold();
    expect(root.position.equals(position)).toBe(true);
    expect(locomotion.state).toEqual({ ...before, vx: 0 });
    locomotion.update(0.02, { axisX: 0, jumpPressed: false });
    expect(locomotion.state.x).toBe(before.x);
    expect(locomotion.state.y).toBeCloseTo(before.y + before.vy * 0.02 - 5 * 0.02 ** 2, 12);
    expect(locomotion.state.vy).toBeCloseTo(before.vy - 0.2, 12);
    advance(locomotion, 0.2);
    expect(locomotion.state.jumps).toBe(1);
    expect(locomotion.state.landings).toBe(1);
    expect(locomotion.state.grounded).toBe(true);
  });

  it('hold also stops grounded movement without drifting on resume', () => {
    const { root, locomotion } = makeLocomotion();
    advance(locomotion, 0.3, 1);
    const position = root.position.clone();
    locomotion.hold();
    advance(locomotion, 0.3);
    expect(root.position.equals(position)).toBe(true);
    expect(locomotion.state.vx).toBe(0);
    expect(locomotion.state.grounded).toBe(true);
  });

  it('reset clears velocity, buffer and counters and uses the absolute origin', () => {
    const { root, locomotion } = makeLocomotion();
    advance(locomotion, FLIGHT_TIME + 0.01, 1, 120, true);
    locomotion.update(0.05, { axisX: -1, jumpPressed: true });
    locomotion.update(0.01, { axisX: -1, jumpPressed: true });
    expect(locomotion.state.jumps).toBe(2);
    expect(locomotion.state.landings).toBe(1);
    root.position.z = -4;
    locomotion.reset();
    expect(root.position.toArray()).toEqual([0, 0.05, 0]);
    expect(locomotion.state).toEqual({ x: 0, y: 0.05, vx: 0, vy: 0, grounded: true, jumps: 0, landings: 0 });
    advance(locomotion, 0.2);
    expect(locomotion.state.jumps).toBe(0);
    expect(locomotion.state.landings).toBe(0);
    expect(root.position.toArray()).toEqual([0, 0.05, 0]);
  });

  it.each([30, 60, 144])('reproduces an event-aligned movement/jump timeline at %sHz', (hz) => {
    const actual = makeLocomotion().locomotion;
    const reference = makeLocomotion().locomotion;
    const timeline = [
      { seconds: 0.24, axisX: 1, jumpPressed: true },
      { seconds: 0.51, axisX: -0.7, jumpPressed: false },
      { seconds: 0.19, axisX: 1, jumpPressed: true },
      { seconds: 0.31, axisX: 0, jumpPressed: false },
      { seconds: 1.5, axisX: 1, jumpPressed: false },
      { seconds: 0.037, axisX: -1, jumpPressed: true },
      { seconds: 0.8, axisX: -1, jumpPressed: false },
    ];
    for (const { seconds, axisX, jumpPressed } of timeline) {
      advance(actual, seconds, axisX, hz, jumpPressed);
      advance(reference, seconds, axisX, 120, jumpPressed);
      expectSameState(actual, reference);
    }
    expect(actual.state.jumps).toBe(3);
    expect(actual.state.landings).toBe(3);
  });

  it.each([30, 60, 144])('samples a single ballistic arc without extra jumps at %sHz', (hz) => {
    const { locomotion } = makeLocomotion();
    let peak = 0.05;
    let landedAt = 0;
    for (let frame = 0; frame < hz; frame++) {
      locomotion.update(1 / hz, { axisX: 0, jumpPressed: frame === 0 });
      const time = (frame + 1) / hz;
      if (time < FLIGHT_TIME) {
        expect(locomotion.state.y).toBeCloseTo(0.05 + LAUNCH_SPEED * time - 5 * time * time, 11);
      } else if (landedAt === 0) {
        landedAt = time;
      }
      peak = Math.max(peak, locomotion.state.y);
    }
    expect(peak).toBeLessThanOrEqual(0.9 + 1e-12);
    expect(peak).toBeGreaterThanOrEqual(0.9 - 5 * (0.5 / hz) ** 2 - 1e-12);
    expect(landedAt).toBeGreaterThanOrEqual(FLIGHT_TIME);
    expect(landedAt - FLIGHT_TIME).toBeLessThan(1 / hz);
    expect(locomotion.state.jumps).toBe(1);
    expect(locomotion.state.landings).toBe(1);
  });

  it.each([0.10001, 1, 60, Number.MAX_VALUE])('caps a long frame of %ss and never catches up later', (dt) => {
    const actual = makeLocomotion().locomotion;
    const reference = makeLocomotion().locomotion;
    actual.update(dt, { axisX: 1, jumpPressed: true });
    reference.update(0.1, { axisX: 1, jumpPressed: true });
    expectSameState(actual, reference);
    expect(actual.state.x).toBeCloseTo(0.04, 12);
    expect(actual.state.y).toBeCloseTo(0.05 + LAUNCH_SPEED * 0.1 - 0.05, 12);
    advance(actual, 0.02, 1);
    advance(reference, 0.02, 1);
    expectSameState(actual, reference);
  });

  it.each([0, -0.1, NaN, Infinity, -Infinity])('ignores invalid dt %s without moving, buffering or consuming time', (dt) => {
    const { root, locomotion } = makeLocomotion();
    advance(locomotion, FLIGHT_TIME - 0.04, 1, 120, true);
    const before = locomotion.state;
    const position = root.position.clone();
    locomotion.update(dt, { axisX: NaN, jumpPressed: true });
    expect(locomotion.state).toEqual(before);
    expect(root.position.equals(position)).toBe(true);
    advance(locomotion, 0.1);
    expect(locomotion.state.jumps).toBe(1);
    expect(locomotion.state.landings).toBe(1);
  });

  it.each([NaN, Infinity, -Infinity])('treats non-finite axis %s as neutral while still allowing a valid jump', (axisX) => {
    const actual = makeLocomotion().locomotion;
    const reference = makeLocomotion().locomotion;
    advance(actual, 0.3, 1);
    advance(reference, 0.3, 1);
    actual.update(0.1, { axisX, jumpPressed: true });
    reference.update(0.1, { axisX: 0, jumpPressed: true });
    expectSameState(actual, reference);
    expect(Object.values(actual.state).every((value) => typeof value !== 'number' || Number.isFinite(value))).toBe(true);
  });

  it.each([-Number.MAX_VALUE, -2, 2, Number.MAX_VALUE])('clamps finite axis %s to the normalized range', (axisX) => {
    const actual = makeLocomotion().locomotion;
    const reference = makeLocomotion().locomotion;
    advance(actual, 0.5, axisX, 60, true);
    advance(reference, 0.5, Math.sign(axisX), 60, true);
    expectSameState(actual, reference);
  });
});
