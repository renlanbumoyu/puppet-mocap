import * as THREE from 'three';

export const JUMP_TUNING = {
  radius: 2.5,
  baseY: 0.05,
  speed: 2.4,
  acceleration: 8,
  braking: 12,
  gravity: 10,
  jumpHeight: 0.85,
  buffer: 0.12,
} as const;

export class JumpLocomotion {
  private vx = 0;
  private vy = 0;
  private grounded = true;
  private jumps = 0;
  private landings = 0;
  private jumpBuffer = 0;

  constructor(private readonly root: THREE.Object3D) {
    this.reset();
  }

  get state(): { x: number; y: number; vx: number; vy: number; grounded: boolean; jumps: number; landings: number } {
    return {
      x: this.root.position.x,
      y: this.root.position.y,
      vx: this.vx,
      vy: this.vy,
      grounded: this.grounded,
      jumps: this.jumps,
      landings: this.landings,
    };
  }

  update(dt: number, intent: { axisX: number; jumpPressed: boolean }): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(dt, 0.1);
    const axis = Number.isFinite(intent.axisX) ? THREE.MathUtils.clamp(intent.axisX, -1, 1) : 0;
    if (intent.jumpPressed) this.jumpBuffer = JUMP_TUNING.buffer;
    this.moveHorizontal(step, axis);
    this.moveVertical(step);
  }

  reset(): void {
    this.root.position.set(0, JUMP_TUNING.baseY, 0);
    this.vx = 0;
    this.vy = 0;
    this.grounded = true;
    this.jumps = 0;
    this.landings = 0;
    this.jumpBuffer = 0;
  }

  hold(): void {
    this.vx = 0;
    this.jumpBuffer = 0;
  }

  private moveHorizontal(dt: number, axis: number): void {
    const target = axis * JUMP_TUNING.speed;
    const rate = axis === 0 ? JUMP_TUNING.braking : JUMP_TUNING.acceleration;
    const radius = JUMP_TUNING.radius;

    // Split at speed caps, reversals and wall contact so frame partitioning cannot change travel.
    while (dt > 0) {
      const difference = target - this.vx;
      const acceleration = Math.sign(difference) * rate;
      const capTime = difference === 0 ? Infinity : Math.abs(difference) / rate;
      const turnTime = acceleration * this.vx < 0 ? -this.vx / acceleration : Infinity;
      const step = Math.min(dt, capTime, turnTime);
      const nextX = this.root.position.x + this.vx * step + 0.5 * acceleration * step * step;

      if (Math.abs(nextX) > radius) {
        const direction = Math.sign(nextX);
        const distance = radius - direction * this.root.position.x;
        const speed = direction * this.vx;
        const contactSpeed = Math.sqrt(Math.max(0, speed * speed + 2 * direction * acceleration * distance));
        const contactTime = distance <= 0 ? 0 : 2 * distance / (speed + contactSpeed);
        dt = Math.max(0, dt - Math.min(step, contactTime));
        this.root.position.x = direction * radius;
        this.vx = 0;
        if (direction * target >= 0) return;
        continue;
      }

      this.root.position.x = nextX;
      this.vx = step === turnTime ? 0 : step === capTime ? target : this.vx + acceleration * step;
      if (Math.abs(nextX) === radius && nextX * this.vx > 0) this.vx = 0;
      dt = Math.max(0, dt - step);
    }
  }

  private moveVertical(dt: number): void {
    const { baseY, gravity, jumpHeight } = JUMP_TUNING;
    while (true) {
      if (this.grounded) {
        if (this.jumpBuffer <= 0) return;
        this.jumpBuffer = 0;
        this.vy = Math.sqrt(2 * gravity * jumpHeight);
        this.grounded = false;
        this.jumps++;
      }

      const height = Math.max(0, this.root.position.y - baseY);
      const landingSpeed = Math.sqrt(this.vy * this.vy + 2 * gravity * height);
      const landingTime = this.vy < 0 ? 2 * height / (landingSpeed - this.vy) : (this.vy + landingSpeed) / gravity;
      if (landingTime > dt + 1e-12) {
        this.root.position.y += this.vy * dt - 0.5 * gravity * dt * dt;
        this.vy -= gravity * dt;
        this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
        return;
      }

      // Compare the buffer at the actual contact time, not the end of this render frame.
      const buffered = this.jumpBuffer > 0 && landingTime <= this.jumpBuffer + 1e-12;
      this.root.position.y = baseY;
      this.vy = 0;
      this.grounded = true;
      this.landings++;
      if (!buffered) this.jumpBuffer = 0;
      dt = Math.max(0, dt - landingTime);
    }
  }
}
