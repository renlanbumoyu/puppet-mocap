export interface ScalarSpringParams {
  stiffness: number;
  damping: number;
  maxOmega: number;
  min: number;
  max: number;
}

const MAX_STEP = 0.1;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export class ScalarSpring {
  value: number;
  velocity = 0;

  constructor(
    private readonly params: ScalarSpringParams,
    initial = 0,
  ) {
    this.value = clamp(initial, params.min, params.max);
  }

  reset(value = 0): void {
    this.value = clamp(value, this.params.min, this.params.max);
    this.velocity = 0;
  }

  step(target: number, dt: number): number {
    if (!Number.isFinite(dt) || dt <= 0) return this.value;
    if (!Number.isFinite(target)) return this.value;

    const step = Math.min(dt, MAX_STEP);
    const { stiffness, damping, maxOmega, min, max } = this.params;

    this.velocity += (target - this.value) * stiffness * step;
    this.velocity *= Math.exp(-damping * step);
    this.velocity = clamp(this.velocity, -maxOmega, maxOmega);
    this.value += this.velocity * step;

    // Zero same-direction velocity at a limit so the spring cannot wind up.
    if (this.value >= max && this.velocity > 0) {
      this.value = max;
      this.velocity = 0;
    } else if (this.value <= min && this.velocity < 0) {
      this.value = min;
      this.velocity = 0;
    }
    this.value = clamp(this.value, min, max);
    return this.value;
  }
}
