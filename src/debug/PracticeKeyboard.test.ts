import { afterEach, describe, expect, it, vi } from 'vitest';
import { PracticeKeyboard } from './PracticeKeyboard';

function setup() {
  vi.stubGlobal('HTMLElement', class {});
  const target = new EventTarget();
  const input = new PracticeKeyboard(target as Window);
  input.setEnabled(true);
  const key = (type: 'keydown' | 'keyup', code: string, repeat = false) => {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { code, repeat });
    target.dispatchEvent(event);
    return event;
  };
  return { input, target, key };
}

afterEach(() => vi.unstubAllGlobals());

describe('PracticeKeyboard', () => {
  it('moves horizontally while Space has no control effect', () => {
    const { input, key } = setup();
    key('keydown', 'KeyD');
    expect(key('keydown', 'Space').defaultPrevented).toBe(false);
    expect(input.consume()).toEqual({ axisX: 1 });
    key('keyup', 'KeyD');
    expect(input.consume()).toEqual({ axisX: 0 });
  });

  it('cancels opposite directions and preserves another held alias', () => {
    const { input, key } = setup();
    key('keydown', 'KeyA');
    key('keydown', 'ArrowLeft');
    key('keyup', 'KeyA');
    expect(input.consume().axisX).toBe(-1);
    key('keydown', 'ArrowRight');
    expect(input.consume().axisX).toBe(0);
    key('keyup', 'ArrowRight');
    expect(input.consume().axisX).toBe(-1);
  });

  it('clears movement on blur and requires a new press after re-enabling', () => {
    const { input, target, key } = setup();
    key('keydown', 'KeyD');
    target.dispatchEvent(new Event('blur'));
    expect(input.consume()).toEqual({ axisX: 0 });
    input.setEnabled(false);
    key('keydown', 'KeyD');
    expect(input.consume().axisX).toBe(0);
    input.setEnabled(true);
    key('keydown', 'KeyA', true);
    expect(input.consume().axisX).toBe(0);
    key('keyup', 'KeyA');
    key('keydown', 'KeyA');
    expect(input.consume().axisX).toBe(-1);
  });
});
