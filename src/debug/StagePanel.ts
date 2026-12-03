import type * as THREE from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DEFAULT_LOOK, type StageLook, type TheaterStage } from '../scene/TheaterStage';
import { STAGE_ASPECTS, type StageAspect, type StageView } from '../scene/StageCamera';
import { STAGE_POSES, type StagePose } from '../scene/StageLayout';

export interface StagePanelOptions {
  container: HTMLElement;
  stage: TheaterStage;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  getView: () => StageView;
  setView: (view: StageView) => void;
  getAspect: () => StageAspect;
  setAspect: (aspect: StageAspect) => void;
  getPose: () => StagePose;
  setPose: (pose: StagePose) => void;
  onClean?: () => void;
}

interface SliderDef {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (v: number) => string;
  onInput: (v: number) => void;
}

export class StagePanel {
  private readonly sliders = new Map<string, { input: HTMLInputElement; value: HTMLElement; def: SliderDef }>();
  private readonly viewChips: HTMLButtonElement[] = [];
  private readonly rotateChip: HTMLButtonElement;
  private readonly poseSelect: HTMLSelectElement;
  private readonly aspectSelect: HTMLSelectElement;
  private readonly opts: StagePanelOptions;

  constructor(opts: StagePanelOptions) {
    this.opts = opts;
    const { container, stage, renderer, controls } = opts;
    container.classList.add('stage-panel');
    container.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'sp-head';
    head.innerHTML = '<span>舞台 · STAGE</span><span class="sp-sub">剧院 · 月夜</span>';
    container.appendChild(head);

    const body = document.createElement('div');
    body.className = 'sp-body';
    container.appendChild(body);
    container.addEventListener('keydown', (event) => event.stopPropagation());
    container.addEventListener('keyup', (event) => event.stopPropagation());

    const lookSection = this.section(body, '灯光与幕布');
    this.slider(lookSection, 'curtain', {
      label: '幕布开合', min: 0, max: 1, step: 0.01, value: stage.look.curtainOpen,
      format: (v) => `${Math.round(v * 100)}%`,
      onInput: (v) => stage.setLook({ curtainOpen: v }),
    });
    this.slider(lookSection, 'spot', {
      label: '追光强度', min: 0, max: 120, step: 1, value: stage.look.spotIntensity,
      format: (v) => v.toFixed(0),
      onInput: (v) => stage.setLook({ spotIntensity: v }),
    });
    this.slider(lookSection, 'godray', {
      label: '体积光', min: 0, max: 0.15, step: 0.005, value: stage.look.godRay,
      format: (v) => v.toFixed(3),
      onInput: (v) => stage.setLook({ godRay: v }),
    });
    this.slider(lookSection, 'dust', {
      label: '尘埃密度', min: 0, max: 1, step: 0.01, value: stage.look.dust,
      format: (v) => `${Math.round(v * 100)}%`,
      onInput: (v) => stage.setLook({ dust: v }),
    });
    this.slider(lookSection, 'foot', {
      label: '脚灯亮度', min: 0, max: 2, step: 0.01, value: stage.look.footlight,
      format: (v) => `${Math.round(v * 100)}%`,
      onInput: (v) => stage.setLook({ footlight: v }),
    });
    this.slider(lookSection, 'exposure', {
      label: '曝光', min: 0.6, max: 1.6, step: 0.01, value: renderer.toneMappingExposure,
      format: (v) => v.toFixed(2),
      onInput: (v) => { renderer.toneMappingExposure = v; },
    });

    const camSection = this.section(body, '镜头');
    const viewRow = document.createElement('div');
    viewRow.className = 'sp-chips';
    const panorama = this.chip(viewRow, '全景', opts.getView() === 'panorama', () => {
      opts.setView('panorama');
      this.syncView();
    });
    const follow = this.chip(viewRow, '游戏', opts.getView() === 'game', () => {
      opts.setView('game');
      this.syncView();
    });
    this.viewChips.push(panorama, follow);
    camSection.appendChild(viewRow);

    const rotateRow = document.createElement('div');
    rotateRow.className = 'sp-chips';
    this.rotateChip = this.chip(rotateRow, '自动环绕', controls.autoRotate, () => {
      controls.autoRotate = !controls.autoRotate;
      controls.autoRotateSpeed = 0.6;
      this.rotateChip.classList.toggle('active', controls.autoRotate);
    });
    rotateRow.appendChild(this.resetButton('复位视角', () => {
      opts.setView(opts.getView());
      this.syncView();
    }));
    camSection.appendChild(rotateRow);
    this.aspectSelect = this.select(camSection, '画幅', STAGE_ASPECTS, opts.getAspect(), (aspect) => {
      opts.setAspect(aspect);
      this.syncView();
    });

    const auditSection = this.section(body, '空间摆位 · 不修改移动参数');
    this.poseSelect = this.select(auditSection, '木偶位置', STAGE_POSES, opts.getPose(), opts.setPose);
    const note = document.createElement('p');
    note.className = 'sp-note';
    note.textContent = '摆位时暂停输入驱动；选择实时输入回到中央。全景查看剧院，游戏镜头查看木偶与月夜天幕。';
    auditSection.appendChild(note);

    const actionRow = document.createElement('div');
    actionRow.className = 'sp-chips';
    actionRow.appendChild(this.resetButton('重置舞台', () => {
      stage.setLook({ ...DEFAULT_LOOK });
      renderer.toneMappingExposure = 1.05;
      this.refresh();
    }));
    actionRow.appendChild(this.resetButton('幕布全开', () => {
      stage.setLook({ curtainOpen: 1 });
      this.refresh();
    }));
    actionRow.appendChild(this.resetButton('幕布闭合', () => {
      stage.setLook({ curtainOpen: 0 });
      this.refresh();
    }));
    if (opts.onClean) {
      actionRow.appendChild(this.resetButton('纯净视角', () => opts.onClean?.()));
    }
    body.appendChild(actionRow);
    this.refresh();
  }

  private select<K extends string>(parent: HTMLElement, text: string, options: Record<K, { label: string }>, value: K, onChange: (key: K) => void): HTMLSelectElement {
    const label = document.createElement('label');
    label.className = 'sp-select';
    label.append(text);
    const select = document.createElement('select');
    select.setAttribute('aria-label', text);
    for (const key of Object.keys(options) as K[]) {
      const option = document.createElement('option');
      option.value = key;
      option.textContent = options[key].label;
      select.appendChild(option);
    }
    select.value = value;
    select.addEventListener('change', () => onChange(select.value as K));
    label.appendChild(select);
    parent.appendChild(label);
    return select;
  }

  private section(parent: HTMLElement, title: string): HTMLElement {
    const sec = document.createElement('div');
    sec.className = 'sp-section';
    const label = document.createElement('div');
    label.className = 'sp-section-label';
    label.textContent = title;
    sec.appendChild(label);
    parent.appendChild(sec);
    return sec;
  }

  private slider(parent: HTMLElement, key: string, def: SliderDef): void {
    const row = document.createElement('label');
    row.className = 'sp-row';
    const label = document.createElement('span');
    label.className = 'sp-label';
    label.textContent = def.label;
    const value = document.createElement('span');
    value.className = 'sp-value';
    value.textContent = def.format(def.value);
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(def.min);
    input.max = String(def.max);
    input.step = String(def.step);
    input.value = String(def.value);
    input.addEventListener('input', () => {
      const v = Number(input.value);
      value.textContent = def.format(v);
      def.onInput(v);
    });
    row.append(label, value, input);
    parent.appendChild(row);
    this.sliders.set(key, { input, value, def });
  }

  private chip(parent: HTMLElement, text: string, active: boolean, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = 'sp-chip' + (active ? ' active' : '');
    btn.textContent = text;
    btn.addEventListener('click', onClick);
    parent.appendChild(btn);
    return btn;
  }

  private resetButton(text: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = 'sp-btn';
    btn.textContent = text;
    btn.addEventListener('click', onClick);
    return btn;
  }

  private syncView(): void {
    const game = this.opts.getView() === 'game';
    this.viewChips[0].classList.toggle('active', !game);
    this.viewChips[1].classList.toggle('active', game);
    this.viewChips[0].setAttribute('aria-pressed', String(!game));
    this.viewChips[1].setAttribute('aria-pressed', String(game));
    this.rotateChip.disabled = game;
    this.rotateChip.classList.toggle('active', this.opts.controls.autoRotate);
  }

  refresh(): void {
    const look: StageLook = this.opts.stage.look;
    const map: Record<string, number> = {
      curtain: look.curtainOpen,
      spot: look.spotIntensity,
      godray: look.godRay,
      dust: look.dust,
      foot: look.footlight,
      exposure: this.opts.renderer.toneMappingExposure,
    };
    for (const [key, v] of Object.entries(map)) {
      const s = this.sliders.get(key);
      if (!s) continue;
      s.input.value = String(v);
      s.value.textContent = s.def.format(v);
    }
    this.syncView();
    this.poseSelect.value = this.opts.getPose();
    this.aspectSelect.value = this.opts.getAspect();
  }
}