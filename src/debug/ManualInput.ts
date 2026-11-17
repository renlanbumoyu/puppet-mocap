import {
  createGestureIntent,
  type GestureIntent,
  type GestureKind,
} from '../gesture/GestureTypes';

const KEY_TO_KIND: Record<string, GestureKind> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

export class ManualInput {
  private enabled = false;
  private held: GestureKind[] = [];
  private override: GestureKind = 'none';
  private current: GestureKind = 'none';

  get intent(): GestureIntent {
    return createGestureIntent(this.current);
  }

  get kind(): GestureKind {
    return this.current;
  }

  setEnabled(on: boolean): void {
    if (this.enabled === on) return;
    this.enabled = on;
    if (on) {
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('blur', this.clear);
    } else {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('blur', this.clear);
      this.clear();
    }
  }

  setIntent(kind: GestureKind): void {
    this.override = kind;
    this.refresh();
  }

  clear = (): void => {
    this.held = [];
    this.override = 'none';
    this.current = 'none';
  };

  private refresh(): void {
    this.current =
      this.override !== 'none'
        ? this.override
        : this.held[this.held.length - 1] ?? 'none';
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.enabled || event.repeat) return;
    const kind = KEY_TO_KIND[event.key];
    if (!kind) return;

    event.preventDefault();
    this.override = 'none';
    if (!this.held.includes(kind)) this.held.push(kind);
    this.refresh();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (!this.enabled) return;
    const kind = KEY_TO_KIND[event.key];
    if (!kind) return;

    event.preventDefault();
    this.held = this.held.filter((item) => item !== kind);
    this.refresh();
  };
}
