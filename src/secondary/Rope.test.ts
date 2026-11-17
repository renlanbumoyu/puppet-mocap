import { describe, expect, it } from 'vitest';
import { Rope, type Vec3Like } from './Rope';

const STEP = 1 / 60;

function catenaryA(span: number, length: number): number {
  let lo = 1e-4;
  let hi = 1e4;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const f = 2 * mid * Math.sinh(span / (2 * mid)) - length;
    if (f > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function run(rope: Rope, top: Vec3Like, bottom: Vec3Like, seconds: number, step = STEP): void {
  const frames = Math.round(seconds / step);
  for (let i = 0; i < frames; i++) rope.update(step, top, bottom);
}

function minSagY(rope: Rope, baseY: number): number {
  let minY = Infinity;
  const p: Vec3Like = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < rope.segments; i++) {
    rope.readPoint(i, p);
    minY = Math.min(minY, p.y);
  }
  return baseY - minY;
}

function maxStretch(rope: Rope): number {
  const segLen = rope.restLength / (rope.segments - 1);
  const a: Vec3Like = { x: 0, y: 0, z: 0 };
  const b: Vec3Like = { x: 0, y: 0, z: 0 };
  let stretch = 0;
  for (let i = 0; i < rope.segments - 1; i++) {
    rope.readPoint(i, a);
    rope.readPoint(i + 1, b);
    const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    stretch = Math.max(stretch, d / segLen);
  }
  return stretch;
}

describe('Rope', () => {
  it('matches the analytic catenary when settled', () => {
    const span = 1.2;
    const top = { x: 0, y: 1, z: 0 };
    const bottom = { x: span, y: 1, z: 0 };
    for (const slack of [0.04, 0.06, 0.1]) {
      const a = catenaryA(span, span * (1 + slack));
      const analytic = a * (Math.cosh(span / (2 * a)) - 1);
      const rope = new Rope(top, bottom, { segments: 8, slack, iterations: 40 });
      run(rope, top, bottom, 8);
      const sim = minSagY(rope, 1);
      expect(Math.abs(sim - analytic) / analytic).toBeLessThan(0.02);
      expect(rope.maxResidual).toBeLessThan(1e-3);
    }
  });

  it('renders a straight line when taut', () => {
    const top = { x: 0, y: 1.6, z: 0 };
    const nominal = { x: 0, y: 0.4, z: 0 };
    const far = { x: 0.6, y: 0.1, z: 0 };
    const rope = new Rope(top, nominal, { segments: 8, slack: 0.06 });
    run(rope, top, far, 2);
    expect(rope.tensionRatio).toBeGreaterThanOrEqual(1);
    const pts = rope.renderPoints();
    expect(pts).toHaveLength(2);
    expect(pts[0]).toEqual(top);
    expect(pts[1]).toEqual(far);
  });

  it('eases into the straight line just below taut (no snap)', () => {
    const top = { x: 0, y: 1.6, z: 0 };
    const nominal = { x: 0, y: 0.4, z: 0 };
    const near = { x: 0, y: 0.33, z: 0 };
    const rope = new Rope(top, nominal, { segments: 24, slack: 0.06, iterations: 16 });
    run(rope, top, near, 4);
    const r = rope.tensionRatio;
    expect(r).toBeGreaterThan(0.9);
    expect(r).toBeLessThan(1);
    const pts = rope.renderPoints();
    expect(pts.length).toBeGreaterThan(2);
    let dev = 0;
    for (let i = 0; i < pts.length; i++) {
      const t = i / (pts.length - 1);
      const lx = top.x + (near.x - top.x) * t;
      const ly = top.y + (near.y - top.y) * t;
      const lz = top.z + (near.z - top.z) * t;
      dev = Math.max(dev, Math.hypot(pts[i].x - lx, pts[i].y - ly, pts[i].z - lz));
    }
    expect(dev).toBeLessThan(1e-3);
    expect(pts[0].x).toBeCloseTo(top.x, 12);
    expect(pts[0].y).toBeCloseTo(top.y, 12);
    expect(pts[0].z).toBeCloseTo(top.z, 12);
    const last = pts[pts.length - 1];
    expect(last.x).toBeCloseTo(near.x, 12);
    expect(last.y).toBeCloseTo(near.y, 12);
    expect(last.z).toBeCloseTo(near.z, 12);
  });

  it('bows sideways when near-vertical and slack', () => {
    const top = { x: 0, y: 1.6, z: 0 };
    const bottom = { x: 0, y: 0.4, z: 0 };
    const rope = new Rope(top, bottom, { segments: 8, slack: 0.06, iterations: 20 });
    run(rope, top, bottom, 8);
    let bulge = 0;
    const p: Vec3Like = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < rope.segments; i++) {
      rope.readPoint(i, p);
      bulge = Math.max(bulge, Math.abs(p.x));
    }
    expect(bulge).toBeGreaterThan(0.08);
    expect(bulge).toBeLessThan(0.2);
  });

  it('is deterministic', () => {
    const top = { x: 0, y: 1.6, z: 0 };
    const a = new Rope(top, { x: 0, y: 0.4, z: 0 });
    const b = new Rope(top, { x: 0, y: 0.4, z: 0 });
    const pa: Vec3Like = { x: 0, y: 0, z: 0 };
    const pb: Vec3Like = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 200; i++) {
      const bottom = { x: Math.sin(i * 0.05) * 0.4, y: 0.4, z: 0 };
      a.update(STEP, top, bottom);
      b.update(STEP, top, bottom);
    }
    for (let i = 0; i < a.segments; i++) {
      a.readPoint(i, pa);
      b.readPoint(i, pb);
      expect(Math.abs(pa.x - pb.x)).toBeLessThan(1e-12);
      expect(Math.abs(pa.y - pb.y)).toBeLessThan(1e-12);
      expect(Math.abs(pa.z - pb.z)).toBeLessThan(1e-12);
    }
  });

  it('stays bounded across frame rates via fixed substeps', () => {
    const top = { x: 0, y: 1.6, z: 0 };
    for (const dt of [1 / 60, 1 / 30, 0.1]) {
      const rope = new Rope(top, { x: 0, y: 0.4, z: 0 }, { segments: 8, iterations: 5 });
      let stretch = 0;
      let finite = true;
      const frames = Math.round(3 / dt);
      for (let i = 0; i < frames; i++) {
        const bottom = {
          x: Math.sin(i * dt * 3) * 0.4,
          y: 0.4 + Math.sin(i * dt * 2) * 0.2,
          z: 0,
        };
        rope.update(dt, top, bottom);
        stretch = Math.max(stretch, maxStretch(rope));
        const p: Vec3Like = { x: 0, y: 0, z: 0 };
        for (let j = 0; j < rope.segments; j++) {
          rope.readPoint(j, p);
          if (!Number.isFinite(p.x + p.y + p.z)) finite = false;
        }
      }
      expect(finite).toBe(true);
      expect(stretch).toBeLessThan(1.2);
    }
  });

  it('restores the seeded rest line on reset', () => {
    const top = { x: 0, y: 1.6, z: 0 };
    const bottom = { x: 0.3, y: 0.4, z: 0.1 };
    const rope = new Rope(top, bottom);
    for (let i = 0; i < 120; i++) {
      rope.update(STEP, top, { x: Math.sin(i * 0.1) * 0.5, y: 0.4, z: 0 });
    }
    rope.reset(top, bottom);
    expect(rope.maxResidual).toBe(0);
    const p: Vec3Like = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < rope.segments; i++) {
      const t = i / (rope.segments - 1);
      rope.readPoint(i, p);
      expect(p.x).toBeCloseTo(top.x + (bottom.x - top.x) * t + Math.sin(t * Math.PI) * 0.001, 12);
      expect(p.y).toBeCloseTo(top.y + (bottom.y - top.y) * t, 12);
      expect(p.z).toBeCloseTo(top.z + (bottom.z - top.z) * t, 12);
    }
  });

  it('ignores non-positive or non-finite dt', () => {
    const top = { x: 0, y: 1.6, z: 0 };
    const bottom = { x: 0, y: 0.4, z: 0 };
    const rope = new Rope(top, bottom);
    const before = rope.renderPoints();
    rope.update(0, top, bottom);
    rope.update(-1, top, bottom);
    rope.update(Number.NaN, top, bottom);
    expect(rope.renderPoints()).toEqual(before);
  });
});
