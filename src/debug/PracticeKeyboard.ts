export function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName));
}

const CODES = new Set(['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight']);

export class PracticeKeyboard {
  private held = new Set<string>();
  private enabled = false;

  constructor(private readonly target: Window = window) {}

  setEnabled(enabled: boolean): void {
    this.clear();
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (enabled) {
      this.target.addEventListener('keydown', this.onDown);
      this.target.addEventListener('keyup', this.onUp);
      this.target.addEventListener('blur', this.clear);
    } else {
      this.target.removeEventListener('keydown', this.onDown);
      this.target.removeEventListener('keyup', this.onUp);
      this.target.removeEventListener('blur', this.clear);
    }
  }

  consume(): { axisX: number } {
    const right = this.held.has('KeyD') || this.held.has('ArrowRight');
    const left = this.held.has('KeyA') || this.held.has('ArrowLeft');
    return { axisX: Number(right) - Number(left) };
  }

  clear = (): void => {
    this.held.clear();
  };

  private onDown = (event: KeyboardEvent): void => {
    if (isTypingTarget(event.target) || !CODES.has(event.code)) return;
    event.preventDefault();
    if (event.repeat || this.held.has(event.code)) return;
    this.held.add(event.code);
  };

  private onUp = (event: KeyboardEvent): void => {
    if (!CODES.has(event.code)) return;
    this.held.delete(event.code);
  };
}
