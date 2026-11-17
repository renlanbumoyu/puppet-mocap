import type {
  DeepPartial,
  GestureTuning,
} from '../gesture/GestureTuning';
import type { SyntheticPoseName } from '../gesture/syntheticPose';
import type { LocomotionTuning } from '../locomotion/LocomotionTuning';
import {
  INPUT_MODE_LABELS,
  type InputMode,
} from './InputMode';

interface GestureSliderSpec {
  label: string;
  min: number;
  max: number;
  step: number;
  digits: number;
  value: (tuning: GestureTuning) => number;
  patch: (value: number) => DeepPartial<GestureTuning>;
}

interface LocomotionSliderSpec {
  label: string;
  min: number;
  max: number;
  step: number;
  digits: number;
  value: (tuning: LocomotionTuning) => number;
  patch: (value: number) => Partial<LocomotionTuning>;
}

export interface LegHangTuning {
  thighPitchDeg: number;
  kneeDeg: number;
  footDeg: number;
}

interface HangSliderSpec {
  label: string;
  min: number;
  max: number;
  step: number;
  digits: number;
  value: (tuning: LegHangTuning) => number;
  patch: (value: number) => Partial<LegHangTuning>;
}

const HANG_SLIDERS: HangSliderSpec[] = [
  {
    label: '大腿前倾',
    min: 0,
    max: 15,
    step: 0.1,
    digits: 1,
    value: (tuning) => tuning.thighPitchDeg,
    patch: (value) => ({ thighPitchDeg: value }),
  },
  {
    label: '膝盖弯曲',
    min: 0,
    max: 25,
    step: 0.1,
    digits: 1,
    value: (tuning) => tuning.kneeDeg,
    patch: (value) => ({ kneeDeg: value }),
  },
  {
    label: '脚掌跖屈',
    min: -8,
    max: 0,
    step: 0.1,
    digits: 1,
    value: (tuning) => tuning.footDeg,
    patch: (value) => ({ footDeg: value }),
  },
];

const GESTURE_SLIDERS: GestureSliderSpec[] = [
  {
    label: '进入角',
    min: 10,
    max: 70,
    step: 0.1,
    digits: 1,
    value: (tuning) => tuning.enterAngleDeg,
    patch: (value) => ({ enterAngleDeg: value }),
  },
  {
    label: '释放角',
    min: 10,
    max: 80,
    step: 0.1,
    digits: 1,
    value: (tuning) => tuning.exitAngleDeg,
    patch: (value) => ({ exitAngleDeg: value }),
  },
  {
    label: 'margin',
    min: 0,
    max: 0.3,
    step: 0.005,
    digits: 3,
    value: (tuning) => tuning.margin,
    patch: (value) => ({ margin: value }),
  },
  {
    label: 'hold enter',
    min: 0,
    max: 0.5,
    step: 0.01,
    digits: 2,
    value: (tuning) => tuning.timingsSec.holdEnter,
    patch: (value) => ({ timingsSec: { holdEnter: value } }),
  },
  {
    label: 'hold exit',
    min: 0,
    max: 0.6,
    step: 0.01,
    digits: 2,
    value: (tuning) => tuning.timingsSec.holdExit,
    patch: (value) => ({ timingsSec: { holdExit: value } }),
  },
  {
    label: 'lost',
    min: 0.05,
    max: 1,
    step: 0.01,
    digits: 2,
    value: (tuning) => tuning.timingsSec.lost,
    patch: (value) => ({ timingsSec: { lost: value } }),
  },
  {
    label: 'cooldown',
    min: 0,
    max: 0.6,
    step: 0.01,
    digits: 2,
    value: (tuning) => tuning.timingsSec.cooldown,
    patch: (value) => ({ timingsSec: { cooldown: value } }),
  },
];

const ANGLE_SLIDERS: GestureSliderSpec[] = [
  {
    label: '指向前倾',
    min: 0,
    max: 60,
    step: 0.1,
    digits: 1,
    value: (tuning) => tuning.targetAnglesDeg.pointForward,
    patch: (value) => ({ targetAnglesDeg: { pointForward: value } }),
  },
  {
    label: '支撑大臂',
    min: 0,
    max: 60,
    step: 0.1,
    digits: 1,
    value: (tuning) => tuning.targetAnglesDeg.supportUpperForward,
    patch: (value) => ({ targetAnglesDeg: { supportUpperForward: value } }),
  },
  {
    label: '支撑小臂',
    min: 0,
    max: 60,
    step: 0.1,
    digits: 1,
    value: (tuning) => tuning.targetAnglesDeg.supportForeUp,
    patch: (value) => ({ targetAnglesDeg: { supportForeUp: value } }),
  },
  {
    label: '上举前倾',
    min: 0,
    max: 60,
    step: 0.1,
    digits: 1,
    value: (tuning) => tuning.targetAnglesDeg.upForward,
    patch: (value) => ({ targetAnglesDeg: { upForward: value } }),
  },
  {
    label: '下压前倾',
    min: 0,
    max: 60,
    step: 0.1,
    digits: 1,
    value: (tuning) => tuning.targetAnglesDeg.downForward,
    patch: (value) => ({ targetAnglesDeg: { downForward: value } }),
  },
];

const LOCOMOTION_SLIDERS: LocomotionSliderSpec[] = [
  {
    label: '水平速度',
    min: 0,
    max: 3,
    step: 0.05,
    digits: 2,
    value: (tuning) => tuning.horizontalSpeed,
    patch: (value) => ({ horizontalSpeed: value }),
  },
  {
    label: '升降速度',
    min: 0,
    max: 2,
    step: 0.05,
    digits: 2,
    value: (tuning) => tuning.verticalSpeed,
    patch: (value) => ({ verticalSpeed: value }),
  },
  {
    label: '水平加速',
    min: 0.5,
    max: 12,
    step: 0.1,
    digits: 1,
    value: (tuning) => tuning.horizontalAcceleration,
    patch: (value) => ({ horizontalAcceleration: value }),
  },
  {
    label: '升降加速',
    min: 0.5,
    max: 12,
    step: 0.1,
    digits: 1,
    value: (tuning) => tuning.verticalAcceleration,
    patch: (value) => ({ verticalAcceleration: value }),
  },
  {
    label: '舞台半径',
    min: 0.3,
    max: 2,
    step: 0.05,
    digits: 2,
    value: (tuning) => tuning.stageRadius,
    patch: (value) => ({ stageRadius: value }),
  },
  {
    label: '最大高度',
    min: 0.2,
    max: 2,
    step: 0.05,
    digits: 2,
    value: (tuning) => tuning.maxHeight,
    patch: (value) => ({ maxHeight: value }),
  },
];

export interface TuningPanelOptions {
  container: HTMLElement;
  getGestureTuning: () => Readonly<GestureTuning>;
  getLocomotionTuning: () => Readonly<LocomotionTuning>;
  onGestureTuning: (patch: DeepPartial<GestureTuning>) => void;
  onLocomotionTuning: (patch: Partial<LocomotionTuning>) => void;
  onMode: (mode: InputMode) => void;
  onPose: (name: SyntheticPoseName) => void;
  getLegHang?: () => Readonly<LegHangTuning>;
  onLegHang?: (patch: Partial<LegHangTuning>) => void;
}

const POSE_LABELS: Array<{ name: SyntheticPoseName; label: string }> = [
  { name: 'neutral', label: '中立' },
  { name: 'left', label: '左' },
  { name: 'right', label: '右' },
  { name: 'up', label: '上' },
  { name: 'down', label: '下' },
];

export class TuningPanel {
  private readonly modeButtons = new Map<InputMode, HTMLButtonElement>();
  private readonly poseButtons = new Map<SyntheticPoseName, HTMLButtonElement>();
  private readonly refreshers: Array<() => void> = [];
  private bodyEl: HTMLElement | null = null;
  private collapseBtn: HTMLButtonElement | null = null;

  constructor(options: TuningPanelOptions) {
    const container = options.container;
    container.replaceChildren();

    const head = document.createElement('div');
    head.className = 'tuning-head';
    const title = document.createElement('span');
    title.textContent = '测试与调参';
    const collapse = document.createElement('button');
    collapse.type = 'button';
    collapse.className = 'tuning-collapse';
    collapse.textContent = '收起';
    head.append(title, collapse);

    const body = document.createElement('div');
    body.className = 'tuning-body';
    this.bodyEl = body;
    this.collapseBtn = collapse;

    collapse.addEventListener('click', () => {
      this.setCollapsed(!body.classList.contains('collapsed'));
    });

    const modeSection = document.createElement('div');
    modeSection.className = 'tuning-section';
    this.addLabel(modeSection, '输入模式');
    const modeRow = document.createElement('div');
    modeRow.className = 'tuning-chips';
    for (const mode of Object.keys(INPUT_MODE_LABELS) as InputMode[]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tuning-chip';
      button.textContent = INPUT_MODE_LABELS[mode];
      button.addEventListener('click', () => options.onMode(mode));
      this.modeButtons.set(mode, button);
      modeRow.appendChild(button);
    }
    modeSection.appendChild(modeRow);

    const poseRow = document.createElement('div');
    poseRow.className = 'tuning-chips';
    for (const pose of POSE_LABELS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tuning-chip';
      button.textContent = pose.label;
      button.addEventListener('click', () => options.onPose(pose.name));
      this.poseButtons.set(pose.name, button);
      poseRow.appendChild(button);
    }
    modeSection.appendChild(poseRow);
    body.appendChild(modeSection);

    const thresholdGroup = this.addGroup(body, '手势阈值', true);
    for (const spec of GESTURE_SLIDERS) {
      this.addSlider(
        thresholdGroup,
        spec.label,
        spec.min,
        spec.max,
        spec.step,
        spec.digits,
        () => spec.value(options.getGestureTuning()),
        (value) => options.onGestureTuning(spec.patch(value)),
      );
    }

    const angleGroup = this.addGroup(body, '基准角', false);
    for (const spec of ANGLE_SLIDERS) {
      this.addSlider(
        angleGroup,
        spec.label,
        spec.min,
        spec.max,
        spec.step,
        spec.digits,
        () => spec.value(options.getGestureTuning()),
        (value) => options.onGestureTuning(spec.patch(value)),
      );
    }

    const locomotionGroup = this.addGroup(body, '移动', false);
    for (const spec of LOCOMOTION_SLIDERS) {
      this.addSlider(
        locomotionGroup,
        spec.label,
        spec.min,
        spec.max,
        spec.step,
        spec.digits,
        () => spec.value(options.getLocomotionTuning()),
        (value) => options.onLocomotionTuning(spec.patch(value)),
      );
    }

    if (options.getLegHang && options.onLegHang) {
      const getLegHang = options.getLegHang;
      const onLegHang = options.onLegHang;
      const hangGroup = this.addGroup(body, '悬垂位', false);
      for (const spec of HANG_SLIDERS) {
        this.addSlider(
          hangGroup,
          spec.label,
          spec.min,
          spec.max,
          spec.step,
          spec.digits,
          () => spec.value(getLegHang()),
          (value) => onLegHang(spec.patch(value)),
        );
      }
    }

    container.append(head, body);
  }

  setCollapsed(collapsed: boolean): void {
    if (!this.bodyEl || !this.collapseBtn) return;
    this.bodyEl.classList.toggle('collapsed', collapsed);
    this.collapseBtn.textContent = collapsed ? '展开' : '收起';
  }

  setMode(mode: InputMode): void {
    for (const [key, button] of this.modeButtons) {
      button.classList.toggle('active', key === mode);
    }
  }

  setPose(name: SyntheticPoseName): void {
    for (const [key, button] of this.poseButtons) {
      button.classList.toggle('active', key === name);
    }
  }

  refresh(): void {
    for (const refresh of this.refreshers) refresh();
  }

  private addLabel(parent: HTMLElement, text: string): void {
    const label = document.createElement('div');
    label.className = 'tuning-label';
    label.textContent = text;
    parent.appendChild(label);
  }

  private addGroup(
    parent: HTMLElement,
    title: string,
    open: boolean,
  ): HTMLElement {
    const details = document.createElement('details');
    details.className = 'tuning-group';
    details.open = open;
    const summary = document.createElement('summary');
    summary.textContent = title;
    const content = document.createElement('div');
    content.className = 'tuning-group-body';
    details.append(summary, content);
    parent.appendChild(details);
    return content;
  }

  private addSlider(
    parent: HTMLElement,
    labelText: string,
    min: number,
    max: number,
    step: number,
    digits: number,
    read: () => number,
    onInput: (value: number) => void,
  ): void {
    const row = document.createElement('label');
    row.className = 'tuning-slider';

    const label = document.createElement('span');
    label.className = 'tuning-slider-label';
    label.textContent = labelText;

    const valueEl = document.createElement('span');
    valueEl.className = 'tuning-slider-value';

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);

    const paint = (): void => {
      const value = Number(input.value);
      valueEl.textContent = value.toFixed(digits);
    };
    const sync = (): void => {
      input.value = String(read());
      paint();
    };

    input.addEventListener('input', () => {
      paint();
      onInput(Number(input.value));
    });

    row.append(label, valueEl, input);
    parent.appendChild(row);
    sync();
    this.refreshers.push(sync);
  }
}
