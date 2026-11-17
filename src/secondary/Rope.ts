export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface RopeOptions {
  segments?: number;
  slack?: number;
  iterations?: number;
  damping?: number;
  substep?: number;
  maxSubsteps?: number;
  gravity?: number;
}

const DEFAULT_SUBSTEP = 1 / 60;
const DEFAULT_MAX_SUBSTEPS = 6;
const REST_BOW = 0.001;
const TAUT_BLEND_START = 0.9;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function distance(a: Vec3Like, b: Vec3Like): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export class Rope {
  readonly segments: number;
  readonly restLength: number;
  private readonly segLen: number;
  private readonly pos: Float64Array;
  private readonly prev: Float64Array;
  private readonly iterations: number;
  private readonly damping: number;
  private readonly substep: number;
  private readonly maxSubsteps: number;
  private readonly gravity: number;

  private readonly top: Vec3Like = { x: 0, y: 0, z: 0 };
  private readonly bottom: Vec3Like = { x: 0, y: 0, z: 0 };
  private acc = 0;
  private residual = 0;

  constructor(top: Vec3Like, bottom: Vec3Like, options: RopeOptions = {}) {
    this.segments = Math.max(2, options.segments ?? 8);
    const slack = options.slack ?? 0.06;
    this.iterations = options.iterations ?? 5;
    this.damping = options.damping ?? 0.98;
    this.substep = options.substep ?? DEFAULT_SUBSTEP;
    this.maxSubsteps = options.maxSubsteps ?? DEFAULT_MAX_SUBSTEPS;
    this.gravity = options.gravity ?? -9.8;
    this.restLength = distance(top, bottom) * (1 + slack);
    this.segLen = this.restLength / (this.segments - 1);
    this.pos = new Float64Array(this.segments * 3);
    this.prev = new Float64Array(this.segments * 3);
    this.reset(top, bottom);
  }

  reset(top: Vec3Like, bottom: Vec3Like): void {
    this.top.x = top.x;
    this.top.y = top.y;
    this.top.z = top.z;
    this.bottom.x = bottom.x;
    this.bottom.y = bottom.y;
    this.bottom.z = bottom.z;
    for (let i = 0; i < this.segments; i++) {
      const t = i / (this.segments - 1);
      const o = i * 3;
      this.pos[o] = top.x + (bottom.x - top.x) * t + Math.sin(t * Math.PI) * REST_BOW;
      this.pos[o + 1] = top.y + (bottom.y - top.y) * t;
      this.pos[o + 2] = top.z + (bottom.z - top.z) * t;
      this.prev[o] = this.pos[o];
      this.prev[o + 1] = this.pos[o + 1];
      this.prev[o + 2] = this.pos[o + 2];
    }
    this.acc = 0;
    this.residual = 0;
  }

  update(dt: number, top: Vec3Like, bottom: Vec3Like): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.top.x = top.x;
    this.top.y = top.y;
    this.top.z = top.z;
    this.bottom.x = bottom.x;
    this.bottom.y = bottom.y;
    this.bottom.z = bottom.z;
    this.acc += Math.min(dt, this.substep * this.maxSubsteps);
    let steps = Math.floor(this.acc / this.substep);
    if (steps > this.maxSubsteps) steps = this.maxSubsteps;
    this.acc -= steps * this.substep;
    for (let s = 0; s < steps; s++) this.substepOnce();
  }

  private substepOnce(): void {
    const n = this.segments;
    const h2 = this.substep * this.substep;
    const g = this.gravity * h2;
    for (let i = 1; i < n - 1; i++) {
      const o = i * 3;
      const vx = (this.pos[o] - this.prev[o]) * this.damping;
      const vy = (this.pos[o + 1] - this.prev[o + 1]) * this.damping;
      const vz = (this.pos[o + 2] - this.prev[o + 2]) * this.damping;
      this.prev[o] = this.pos[o];
      this.prev[o + 1] = this.pos[o + 1];
      this.prev[o + 2] = this.pos[o + 2];
      this.pos[o] += vx;
      this.pos[o + 1] += vy + g;
      this.pos[o + 2] += vz;
    }
    this.pinEnds();
    for (let iter = 0; iter < this.iterations; iter++) {
      for (let i = 0; i < n - 1; i++) {
        const a = i * 3;
        const b = (i + 1) * 3;
        const dx = this.pos[b] - this.pos[a];
        const dy = this.pos[b + 1] - this.pos[a + 1];
        const dz = this.pos[b + 2] - this.pos[a + 2];
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
        const diff = (dist - this.segLen) / dist;
        const wa = i === 0 ? 0 : 0.5;
        const wb = i + 1 === n - 1 ? 0 : 0.5;
        const sum = wa + wb || 1;
        const fa = (wa / sum) * diff;
        const fb = (wb / sum) * diff;
        this.pos[a] += dx * fa;
        this.pos[a + 1] += dy * fa;
        this.pos[a + 2] += dz * fa;
        this.pos[b] -= dx * fb;
        this.pos[b + 1] -= dy * fb;
        this.pos[b + 2] -= dz * fb;
      }
      this.pinEnds();
    }
    let residual = 0;
    for (let i = 0; i < n - 1; i++) {
      const a = i * 3;
      const b = (i + 1) * 3;
      const dx = this.pos[b] - this.pos[a];
      const dy = this.pos[b + 1] - this.pos[a + 1];
      const dz = this.pos[b + 2] - this.pos[a + 2];
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      residual = Math.max(residual, Math.abs(dist - this.segLen));
    }
    this.residual = residual;
  }

  private pinEnds(): void {
    const last = (this.segments - 1) * 3;
    this.pos[0] = this.top.x;
    this.pos[1] = this.top.y;
    this.pos[2] = this.top.z;
    this.pos[last] = this.bottom.x;
    this.pos[last + 1] = this.bottom.y;
    this.pos[last + 2] = this.bottom.z;
  }

  get tensionRatio(): number {
    return distance(this.top, this.bottom) / this.restLength;
  }

  get maxResidual(): number {
    return this.residual;
  }

  readPoint(i: number, out: Vec3Like): Vec3Like {
    const o = i * 3;
    out.x = this.pos[o];
    out.y = this.pos[o + 1];
    out.z = this.pos[o + 2];
    return out;
  }

  renderPoints(): Vec3Like[] {
    const r = this.tensionRatio;
    if (r >= 1) {
      return [
        { x: this.top.x, y: this.top.y, z: this.top.z },
        { x: this.bottom.x, y: this.bottom.y, z: this.bottom.z },
      ];
    }
    // 接近绷紧时把粒子连续混向理想直线，避免松弛→绷紧的形状突跳
    const s = smoothstep(clamp01((r - TAUT_BLEND_START) / (1 - TAUT_BLEND_START)));
    const n = this.segments;
    const out: Vec3Like[] = [];
    for (let i = 0; i < n; i++) {
      const p = this.readPoint(i, { x: 0, y: 0, z: 0 });
      if (s > 0) {
        const t = i / (n - 1);
        p.x += (this.top.x + (this.bottom.x - this.top.x) * t - p.x) * s;
        p.y += (this.top.y + (this.bottom.y - this.top.y) * t - p.y) * s;
        p.z += (this.top.z + (this.bottom.z - this.top.z) * t - p.z) * s;
      }
      out.push(p);
    }
    return out;
  }

  debugSnapshot(): {
    segments: number;
    restLength: number;
    tensionRatio: number;
    maxResidual: number;
  } {
    return {
      segments: this.segments,
      restLength: this.restLength,
      tensionRatio: this.tensionRatio,
      maxResidual: this.residual,
    };
  }
}
