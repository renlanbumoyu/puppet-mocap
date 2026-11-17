import type { MocapFrame } from '../types';

export interface Stage {
  readonly missing: readonly string[];
  update(dt: number, frame: MocapFrame): void;
  reset(): void;
}