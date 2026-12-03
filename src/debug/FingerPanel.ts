import { PALM_CONTROL, type FingerState, type HandSample } from '../input/FingerController';
import type { InputMode } from './InputMode';
import './fingerPractice.css';

interface PanelOptions {
  container: HTMLElement;
  video: HTMLVideoElement;
  onCamera: () => void;
  onKeyboard: () => void;
  onPause: () => void;
  onDebug: () => void;
}

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
] as const;

export class FingerPanel {
  private readonly instruction: HTMLElement;
  private readonly telemetry: HTMLElement;
  private readonly indicator: HTMLElement;
  private readonly pause: HTMLButtonElement;
  private readonly camera: HTMLButtonElement;
  private readonly keyboard: HTMLButtonElement;
  private readonly overlay: HTMLCanvasElement;
  private readonly trackingLabel: HTMLElement;

  constructor(private readonly options: PanelOptions) {
    options.container.innerHTML = `
      <div class="practice-heading"><strong>手掌直接控制</strong><span>不校准 · 不跳跃</span>
        <button type="button" data-action="debug" class="quiet">旧调试</button></div>
      <div class="practice-instruction" aria-live="polite"></div>
      <div class="practice-feedback"><span>舞台左</span><div class="axis-track"><i></i></div><span>舞台右</span>
        <output class="practice-telemetry"></output></div>
      <div class="practice-actions">
        <button type="button" data-action="camera">开启摄像头</button>
        <button type="button" data-action="keyboard">键盘横移</button>
        <button type="button" data-action="pause">暂停 · Esc</button>
      </div>
      <p class="practice-help">掌心对准预览中线，小幅向左或向右滑动；两条边线对应舞台两端。<br>
        移动整只手掌，不是弯食指。手掌停住，木偶就停住；前臂可以支撑在桌上。</p>`;
    const query = <T extends HTMLElement>(selector: string): T => options.container.querySelector<T>(selector)!;
    this.instruction = query('.practice-instruction');
    this.telemetry = query('.practice-telemetry');
    this.indicator = query('.axis-track i');
    this.pause = query('[data-action="pause"]');
    this.camera = query('[data-action="camera"]');
    this.keyboard = query('[data-action="keyboard"]');
    for (const [name, action] of Object.entries({
      camera: options.onCamera, keyboard: options.onKeyboard,
      pause: options.onPause, debug: options.onDebug,
    })) {
      query<HTMLButtonElement>(`[data-action="${name}"]`).addEventListener('click', (event) => {
        (event.currentTarget as HTMLButtonElement).blur();
        action();
      });
    }
    this.overlay = document.createElement('canvas');
    this.overlay.className = 'hand-overlay';
    this.overlay.setAttribute('aria-hidden', 'true');
    this.trackingLabel = document.createElement('span');
    this.trackingLabel.className = 'tracking-label';
    options.video.parentElement!.append(this.overlay, this.trackingLabel);
  }

  update(data: {
    mode: InputMode; finger: FingerState; ready: boolean; paused: boolean;
    connection: string; position: number;
  }): void {
    const keyboard = data.mode === 'finger-keyboard';
    const message = !keyboard && !data.ready ? data.connection
      : data.paused ? (keyboard ? '已暂停，按 Esc 或点继续；A / D 横移，不跳跃。' : '木偶已暂停，按 Esc 或点继续；摄像头骨架仍可查看。')
      : keyboard ? 'A / D 或 ← / → 横移，松键停止；这一版没有跳跃。'
      : data.finger.instruction;
    if (this.instruction.textContent !== message) this.instruction.textContent = message;
    this.camera.disabled = !keyboard && data.ready;
    this.camera.textContent = !keyboard && data.ready ? '摄像头已连接' : '开启摄像头';
    this.keyboard.setAttribute('aria-pressed', String(keyboard));
    this.pause.textContent = data.paused ? '继续 · Esc' : '暂停 · Esc';
    this.pause.setAttribute('aria-pressed', String(data.paused));
    this.indicator.style.left = `${50 + data.position / PALM_CONTROL.stageRadius * 48}%`;
    const age = Number.isFinite(data.finger.ageMs) ? `${Math.round(data.finger.ageMs)} ms` : '等待手点';
    const palm = data.finger.palmX === null ? '未识别手掌' : `掌心 ${Math.round(data.finger.palmX * 100)}%`;
    this.telemetry.textContent = keyboard ? `位置 ${data.position.toFixed(2)}` : `${palm} · ${age}`;
    this.trackingLabel.textContent = keyboard || !data.ready ? '摄像头未开启'
      : data.paused ? '木偶暂停 · 骨架实时显示'
      : data.finger.phase === 'tracking' ? '21 点手部骨架 · 掌心控制' : '等待手掌进入画面';
  }

  drawHand(sample: HandSample | null, now: number): void {
    const video = this.options.video;
    const width = video.clientWidth;
    const height = video.clientHeight;
    if (this.overlay.width !== width || this.overlay.height !== height) {
      this.overlay.width = width;
      this.overlay.height = height;
    }
    const context = this.overlay.getContext('2d');
    if (!context || width === 0 || height === 0) return;
    context.clearRect(0, 0, width, height);
    const aspect = video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 16 / 9;
    const drawWidth = Math.min(width, height * aspect);
    const drawHeight = drawWidth / aspect;
    const ox = (width - drawWidth) / 2;
    const oy = (height - drawHeight) / 2;
    context.fillStyle = '#e0b97e12';
    context.fillRect(ox + drawWidth * (.5 - PALM_CONTROL.halfRange), oy,
      drawWidth * PALM_CONTROL.halfRange * 2, drawHeight);
    context.setLineDash([4, 4]);
    context.lineWidth = 1;
    context.strokeStyle = '#f4d39488';
    context.fillStyle = '#f4d394';
    context.font = '11px sans-serif';
    context.textAlign = 'center';
    for (const [fraction, label] of [
      [.5 - PALM_CONTROL.halfRange, '左'], [.5, '中'], [.5 + PALM_CONTROL.halfRange, '右'],
    ] as const) {
      const x = ox + fraction * drawWidth;
      context.beginPath();
      context.moveTo(x, oy + 24);
      context.lineTo(x, oy + drawHeight - 20);
      context.stroke();
      context.fillText(label, x, oy + drawHeight - 6);
    }
    context.setLineDash([]);
    if (!sample || now - sample.capturedAt > PALM_CONTROL.maxAgeMs || now < sample.capturedAt) return;
    for (const hand of sample.hands) {
      if (hand.landmarks.length !== 21 || hand.landmarks.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) continue;
      const points = hand.landmarks.map(point => ({ x: ox + (1 - point.x) * drawWidth, y: oy + point.y * drawHeight }));
      context.lineWidth = 2;
      context.strokeStyle = '#91dcb1';
      context.beginPath();
      for (const [from, to] of HAND_CONNECTIONS) {
        context.moveTo(points[from].x, points[from].y);
        context.lineTo(points[to].x, points[to].y);
      }
      context.stroke();
      context.fillStyle = '#e3ffed';
      for (const point of points) {
        context.beginPath();
        context.arc(point.x, point.y, 2.5, 0, Math.PI * 2);
        context.fill();
      }
      const palm = [0, 5, 9, 13, 17].map(index => points[index]);
      context.strokeStyle = '#f4d394';
      context.beginPath();
      context.arc(palm.reduce((sum, point) => sum + point.x, 0) / 5,
        palm.reduce((sum, point) => sum + point.y, 0) / 5, 7, 0, Math.PI * 2);
      context.stroke();
    }
  }
}
