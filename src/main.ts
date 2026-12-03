import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  INPUT_MODE_LABELS,
  parseInputMode,
  isPracticeMode,
  type InputMode,
} from './debug/InputMode';
import { ManualInput } from './debug/ManualInput';
import { ManualPoseInput } from './debug/ManualPoseInput';
import { TuningPanel } from './debug/TuningPanel';
import { PracticeKeyboard, isTypingTarget } from './debug/PracticeKeyboard';
import { FingerPanel } from './debug/FingerPanel';
import { FingerController, followPalmX, PALM_CONTROL } from './input/FingerController';
import { JumpLocomotion } from './locomotion/JumpLocomotion';
import {
  GestureRecognizer,
  type GestureResult,
} from './gesture/GestureRecognizer';
import type {
  DeepPartial,
  GestureTuning,
} from './gesture/GestureTuning';
import {
  createGestureIntent,
  type GestureKind,
} from './gesture/GestureTypes';
import type { SyntheticPoseName } from './gesture/syntheticPose';
import { MocapSource } from './input/MocapSource';
import type { LocomotionTuning } from './locomotion/LocomotionTuning';
import type { MocapFrame } from './motion/types';
import { Locomotion } from './locomotion/Locomotion';
import { MotionDriver } from './motion/MotionDriver';
import { createMarionette } from './puppet/createMarionette';
import { MarionetteSprings } from './puppet/MarionetteSprings';
import { validateRig } from './puppet/validateRig';
import { setSuspension } from './secondary/suspension';
import { RootMotion } from './secondary/RootMotion';
import { LegSpring } from './secondary/LegSpring';
import { ControlBar } from './secondary/ControlBar';
import { StringSet } from './secondary/StringSet';
import { createTheaterStage } from './scene/TheaterStage';
import { StagePanel } from './debug/StagePanel';
import { TheaterAudio } from './scene/TheaterAudio';
import { frameStageCamera, framePracticeCamera, STAGE_ASPECTS, type StageAspect, type StageView } from './scene/StageCamera';
import { STAGE_POSES, type StagePose } from './scene/StageLayout';

type StatusState = 'ok' | 'warn' | 'err';

function mustElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`缺少 DOM 元素 #${id}`);
  return element as T;
}

const appEl = mustElement<HTMLDivElement>('app');
const videoEl = mustElement<HTMLVideoElement>('camera');
const statusEl = mustElement<HTMLDivElement>('status');
const statsEl = mustElement<HTMLDivElement>('stats');
const bootEl = mustElement<HTMLDivElement>('boot');
const overlayEl = mustElement<HTMLDivElement>('overlay');
const tuningEl = mustElement<HTMLDivElement>('tuning');
const stagePanelEl = mustElement<HTMLDivElement>('stagepanel');
const muteEl = mustElement<HTMLButtonElement>('mute');
const restoreEl = mustElement<HTMLButtonElement>('restorehud');

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.info.autoReset = false;
renderer.domElement.style.position = 'absolute';
renderer.domElement.style.left = '50%';
renderer.domElement.style.top = '50%';
renderer.domElement.style.transform = 'translate(-50%, -50%)';
appEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const bgCanvas = document.createElement('canvas');
bgCanvas.width = 16;
bgCanvas.height = 256;
const bgContext = bgCanvas.getContext('2d');
if (bgContext) {
  const gradient = bgContext.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0, '#2c231c');
  gradient.addColorStop(0.52, '#19130f');
  gradient.addColorStop(1, '#0a0705');
  bgContext.fillStyle = gradient;
  bgContext.fillRect(0, 0, 16, 256);
  const bgTexture = new THREE.CanvasTexture(bgCanvas);
  bgTexture.colorSpace = THREE.SRGBColorSpace;
  scene.background = bgTexture;
}
scene.fog = new THREE.Fog(0x0a0705, 30, 70);

const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.05,
  120,
);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.065;
controls.minDistance = 6;
controls.maxDistance = 80;
controls.minPolarAngle = Math.PI * 0.2;
controls.maxPolarAngle = Math.PI * 0.5;
controls.minAzimuthAngle = -Math.PI / 3;
controls.maxAzimuthAngle = Math.PI / 3;
controls.enablePan = false;

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.32;
pmrem.dispose();

const hemi = new THREE.HemisphereLight(0xffe2c0, 0x2c1e16, 0.5);
scene.add(hemi);

const keyLight = new THREE.DirectionalLight(0xffd9a8, 2.2);
keyLight.position.set(6, 12, 8);
keyLight.target.position.set(0, 3, -1);
scene.add(keyLight.target);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 40;
keyLight.shadow.camera.left = -11;
keyLight.shadow.camera.right = 11;
keyLight.shadow.camera.top = 10;
keyLight.shadow.camera.bottom = -10;
keyLight.shadow.bias = -0.0006;
keyLight.shadow.normalBias = 0.02;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0x9fb6d0, 0.8);
fillLight.position.set(-3, 1.7, -1.5);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xffb070, 0.55);
rimLight.position.set(-1.4, 2.4, -3);
scene.add(rimLight);

const stage = createTheaterStage();
scene.add(stage.group);

const shadowCanvas = document.createElement('canvas');
shadowCanvas.width = 256;
shadowCanvas.height = 256;
const shadowContext = shadowCanvas.getContext('2d');
if (shadowContext) {
  const shadowGradient = shadowContext.createRadialGradient(128, 128, 8, 128, 128, 128);
  shadowGradient.addColorStop(0, 'rgba(0,0,0,0.52)');
  shadowGradient.addColorStop(0.55, 'rgba(0,0,0,0.24)');
  shadowGradient.addColorStop(1, 'rgba(0,0,0,0)');
  shadowContext.fillStyle = shadowGradient;
  shadowContext.fillRect(0, 0, 256, 256);
}
const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
const contactShadowMaterial = new THREE.MeshBasicMaterial({
  map: shadowTexture,
  transparent: true,
  depthWrite: false,
  opacity: 0.85,
});
const contactShadow = new THREE.Mesh(
  new THREE.PlaneGeometry(1.5, 1.5),
  contactShadowMaterial,
);
contactShadow.rotation.x = -Math.PI / 2;
contactShadow.position.y = 0.0015;
contactShadow.renderOrder = 1;
scene.add(contactShadow);

const puppet = createMarionette();
const validation = validateRig(puppet);
scene.add(puppet.root);
for (const mesh of puppet.skinnedMeshes) scene.add(mesh);

if (validation.errors.length) {
  console.error('Rig 自检失败', validation.errors);
}
if (validation.warnings.length) {
  console.info('Rig 自检提示', validation.warnings);
}

const springs = new MarionetteSprings(puppet);
springs.setEnabled(true);
setSuspension(puppet.root);

const params = new URLSearchParams(window.location.search);
let mode = parseInputMode(params.get('input'));
document.body.classList.toggle('practice', isPracticeMode(mode));
const fingerController = new FingerController();
const practiceKeyboard = new PracticeKeyboard();
const jumpLocomotion = new JumpLocomotion(puppet.root);
let fingerPanel: FingerPanel | null = null;
let practiceSeconds = 0;
let practiceAxis = 0;
let practiceHeld = true;
let discardPracticeDelta = true;
const practiceRotation = new THREE.Quaternion();
const practiceAxisZ = new THREE.Vector3(0, 0, 1);
const recognizer = new GestureRecognizer();
const locomotion = new Locomotion(puppet.root);
const rootMotion = new RootMotion(puppet.root);
const legSpring = new LegSpring(puppet);
const controlBar = new ControlBar(puppet.root.position, {
  // 板必须高于头顶挂环，否则 head 丝线长度为负/退化
  height: puppet.anchors.ring.y + 0.35,
  // 木偶面朝 +z（相机侧），板放在身后 −z，丝线从后上方斜拉
  behind: -0.2,
});
scene.add(controlBar.group);
const strings = new StringSet(puppet, controlBar);
scene.add(strings.group);
strings.setResolution(window.innerWidth, window.innerHeight);

let stageView: StageView = params.get('view') === 'game' || isPracticeMode(mode) ? 'game' : 'panorama';
let stageAspect: StageAspect = 'window';
let stagePose: StagePose = 'live';

function setStageView(view: StageView): void {
  controls.autoRotate = false;
  controls.enableDamping = false;
  controls.update();
  stageView = view;
  if (isPracticeMode(mode)) framePracticeCamera(camera, controls.target);
  else frameStageCamera(camera, controls.target, view, puppet.root.position);
  controls.enabled = !isPracticeMode(mode) && view === 'panorama';
  controls.enableDamping = true;
  controls.update();
}

function resizeStage(): void {
  const practiceHeight = isPracticeMode(mode) ? mustElement('practice').getBoundingClientRect().height : 0;
  const availableHeight = Math.max(120, window.innerHeight - practiceHeight);
  const aspect = isPracticeMode(mode) ? window.innerWidth / availableHeight
    : STAGE_ASPECTS[stageAspect].value ?? window.innerWidth / window.innerHeight;
  const width = Math.min(window.innerWidth, availableHeight * aspect);
  const height = width / aspect;
  camera.aspect = aspect;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height);
  strings.setResolution(width, height);
  setStageView(stageView);
}

setStageView(stageView);
const stagePanel = new StagePanel({
  container: stagePanelEl,
  stage,
  renderer,
  controls,
  getView: () => stageView,
  setView: setStageView,
  getAspect: () => stageAspect,
  setAspect: (aspect) => { stageAspect = aspect; resizeStage(); },
  getPose: () => stagePose,
  setPose: setStagePose,
  onClean: () => setClean(true),
});

const audio = new TheaterAudio();
function renderMute(): void {
  const muted = audio.isMuted;
  muteEl.classList.toggle('muted', muted);
  muteEl.setAttribute('aria-pressed', String(!muted));
  muteEl.querySelector('.mute-label')!.textContent = muted ? '声音 关' : '声音 开';
  (muteEl.querySelector('.mute-wave') as SVGElement).style.opacity = muted ? '0.15' : '1';
  (muteEl.querySelector('.mute-cross') as SVGElement).style.opacity = muted ? '1' : '0';
}
function setClean(clean: boolean): void {
  document.body.classList.toggle('clean', clean);
  restoreEl.classList.toggle('show', clean);
}
restoreEl.addEventListener('click', () => setClean(false));

muteEl.addEventListener('click', () => {
  audio.start();
  audio.toggle();
  renderMute();
});
const startAudioOnce = () => {
  audio.start();
  renderMute();
  window.removeEventListener('pointerdown', startAudioOnce);
  window.removeEventListener('keydown', startAudioOnce);
};
window.addEventListener('pointerdown', startAudioOnce);
window.addEventListener('keydown', startAudioOnce);
renderMute();
const manualInput = new ManualInput();
const manualPose = new ManualPoseInput();
manualPose.refresh(recognizer.settings);
const noIntent = createGestureIntent('none');
const emptyFrame: MocapFrame = { pose: null, leftHand: null, rightHand: null };

let lastGesture: GestureResult | null = null;
let tuningPanel: TuningPanel | null = null;

const MANUAL_POSE_KEYS: Record<string, SyntheticPoseName> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  '1': 'neutral',
  '2': 'left',
  '3': 'right',
  '4': 'up',
  '5': 'down',
};

let handsOn = false;
let legsOn = false;
let paused = false;
let driver = new MotionDriver(puppet.root, { hands: handsOn, legs: legsOn });

const bonesHelper = new THREE.SkeletonHelper(puppet.root);
bonesHelper.visible = false;
bonesHelper.renderOrder = 10;
const bonesMaterial = bonesHelper.material as THREE.LineBasicMaterial;
bonesMaterial.depthTest = false;
bonesMaterial.transparent = true;
bonesMaterial.opacity = 0.9;
bonesMaterial.color.set(0x7fe0d0);
scene.add(bonesHelper);

let connection: { text: string; state: StatusState } = {
  text: '正在启动…',
  state: 'warn',
};
let flashTimer: number | undefined;

function applyStatus(text: string, state: StatusState): void {
  statusEl.textContent = text;
  statusEl.className = `status ${state}`;
}

function applyConnectionStatus(): void {
  applyStatus(connection.text, connection.state);
}

function flashStatus(text: string, state: StatusState, duration = 1400): void {
  if (flashTimer !== undefined) window.clearTimeout(flashTimer);
  applyStatus(text, state);
  flashTimer = window.setTimeout(() => {
    flashTimer = undefined;
    if (!paused) applyConnectionStatus();
  }, duration);
}

function restoreRestPose(): void {
  for (const [name, bone] of puppet.bones) {
    const rest = puppet.restQuaternions.get(name);
    if (rest) bone.quaternion.copy(rest);
  }
  puppet.root.updateMatrixWorld(true);
}

function resetPose(): void {
  stagePose = 'live';
  stagePanel.refresh();
  manualInput.clear();
  manualPose.clear(recognizer.settings);
  tuningPanel?.setPose('neutral');
  recognizer.reset();
  lastGesture = null;
  locomotion.reset();
  practiceKeyboard.clear();
  fingerController.suspend();
  jumpLocomotion.reset();
  practiceSeconds = 0;
  practiceAxis = 0;
  practiceHeld = true;
  driver.reset();
  restoreRestPose();
  if (isPracticeMode(mode)) applyPracticePose();
  springs.reset();
  rootMotion.reset();
  legSpring.reset();
  controlBar.reset(puppet.root.position);
  strings.reset();
  flashStatus(isPracticeMode(mode) ? '已归位 · 输入重新准备' : '已重置 · T-pose', 'ok');
  updateHud();
}

function setStagePose(pose: StagePose): void {
  resetPose();
  stagePose = pose;
  const position = STAGE_POSES[pose].position;
  if (position) {
    puppet.root.position.set(position[0], position[1], position[2]);
    puppet.root.updateMatrixWorld(true);
    rootMotion.reset();
    controlBar.reset(puppet.root.position);
    strings.reset();
    flashStatus(`M0 静态摆位 · ${STAGE_POSES[pose].label} · 输入暂不驱动`, 'warn');
  }
  if (stageView === 'game') setStageView(stageView);
  stagePanel.refresh();
  updateHud();
}

function rebuildDriver(): void {
  driver.reset();
  restoreRestPose();
  springs.reset();
  rootMotion.reset();
  legSpring.reset();
  legSpring.setEnabled(springs.isEnabled && !legsOn);
  controlBar.reset(puppet.root.position);
  strings.reset();
  driver = new MotionDriver(puppet.root, { hands: handsOn, legs: legsOn });
  updateHud();
}

const source = new MocapSource({
  video: videoEl,
  hands: true,
  complexity: 'lite',
  onReady: () => {
    if (mode !== 'camera' && mode !== 'finger-camera') return;
    connection = { text: mode === 'finger-camera' ? '摄像头已连接 · 手掌横移直接控制' : '摄像头已连接 · 木偶跟随中', state: 'ok' };
    refreshPracticePanel();
    overlayEl.classList.add('hidden');
    if (!paused) applyConnectionStatus();
  },
  onProgress: (loaded, total) => {
    if (total > 0) {
      const pct = Math.min(100, Math.round((loaded / total) * 100));
      bootEl.textContent = `加载模型 ${pct}% · 等待摄像头`;
      if (mode === 'finger-camera') {
        connection = { text: bootEl.textContent, state: 'warn' };
        refreshPracticePanel();
      }
    }
  },
  onError: (message) => {
    if (mode !== 'camera' && mode !== 'finger-camera') return;
    fingerController.suspend();
    jumpLocomotion.hold();
    connection = { text: message, state: 'err' };
    refreshPracticePanel();
    overlayEl.classList.add('hidden');
    if (!paused) applyConnectionStatus();
    console.warn(message);
  },
});

function applyMode(next: InputMode): void {
  mode = next;
  document.body.classList.toggle('practice', isPracticeMode(mode));
  setClean(false);
  paused = isPracticeMode(mode) && document.hidden;
  driver.setEnabled(!paused);
  fingerController.reset();
  practiceKeyboard.setEnabled(mode === 'finger-keyboard' && !paused);
  source.setHandsOnly(mode === 'finger-camera');
  controlBar.setFollowBounds(isPracticeMode(mode) ? { x: 0.35, y: 0.01, z: 0.04 } : null);
  discardPracticeDelta = true;
  if (mode !== 'camera' && mode !== 'finger-camera') source.stop();
  legSpring.setEnabled(springs.isEnabled && (isPracticeMode(mode) || !legsOn));
  resetPose();
  resizeStage();
  manualInput.setEnabled(mode === 'manual-intent');
  if (mode !== 'manual-intent') manualInput.clear();
  recognizer.reset();
  lastGesture = null;
  tuningPanel?.setMode(mode);
  tuningPanel?.setPose(manualPose.poseName);

  if (mode === 'camera') {
    if (source.isReady) {
      connection = { text: '摄像头已连接 · 木偶跟随中', state: 'ok' };
      overlayEl.classList.add('hidden');
    } else {
      connection = { text: '正在启动…', state: 'warn' };
      overlayEl.classList.remove('hidden');
      source.start();
    }
  } else if (mode === 'finger-camera') {
    connection = { text: source.isReady ? '摄像头已连接 · 手掌横移直接控制' : '开启摄像头后就能看到手部骨架；手掌左右移动，木偶直接跟随。', state: 'ok' };
    overlayEl.classList.add('hidden');
  } else if (mode === 'finger-keyboard') {
    connection = { text: '键盘横移 · A/D 或方向键 · Esc 暂停 · 不跳跃', state: 'ok' };
    overlayEl.classList.add('hidden');
  } else if (mode === 'manual-intent') {
    connection = { text: '手动意图测试 · 方向键控制', state: 'ok' };
    overlayEl.classList.add('hidden');
  } else {
    connection = { text: '手动姿态测试 · 面板/方向键选择姿态', state: 'ok' };
    overlayEl.classList.add('hidden');
  }

  if (!paused) applyConnectionStatus();
  else applyStatus('已暂停 · Esc 继续', 'warn');
  refreshPracticePanel();
  updateHud();
}

function selectManualPose(name: SyntheticPoseName): void {
  if (mode !== 'manual-pose') applyMode('manual-pose');
  manualPose.setPose(name, recognizer.settings);
  tuningPanel?.setPose(name);
  updateHud();
}

function cycleMode(): void {
  const order: InputMode[] = ['finger-camera', 'finger-keyboard', 'camera', 'manual-intent', 'manual-pose'];
  applyMode(order[(order.indexOf(mode) + 1) % order.length]);
}

function setGestureTuning(patch: DeepPartial<GestureTuning>): void {
  recognizer.setTuning(patch);
  manualPose.refresh(recognizer.settings);
  tuningPanel?.refresh();
  updateHud();
}

function setLocomotionTuning(patch: Partial<LocomotionTuning>): void {
  locomotion.setTuning(patch);
  tuningPanel?.refresh();
  updateHud();
}

function setManualIntent(kind: GestureKind): void {
  if (mode !== 'manual-intent') applyMode('manual-intent');
  manualInput.setIntent(kind);
  updateHud();
}

tuningPanel = new TuningPanel({
  container: tuningEl,
  getGestureTuning: () => recognizer.settings,
  getLocomotionTuning: () => locomotion.settings,
  onGestureTuning: setGestureTuning,
  onLocomotionTuning: setLocomotionTuning,
  getLegHang: () => {
    const hang = legSpring.getHangPose();
    return {
      thighPitchDeg: THREE.MathUtils.radToDeg(hang.thighPitch),
      kneeDeg: THREE.MathUtils.radToDeg(hang.knee),
      footDeg: THREE.MathUtils.radToDeg(hang.foot),
    };
  },
  onLegHang: (patch) => {
    const pose: Partial<{ thighPitch: number; knee: number; foot: number }> = {};
    if (patch.thighPitchDeg !== undefined) pose.thighPitch = THREE.MathUtils.degToRad(patch.thighPitchDeg);
    if (patch.kneeDeg !== undefined) pose.knee = THREE.MathUtils.degToRad(patch.kneeDeg);
    if (patch.footDeg !== undefined) pose.foot = THREE.MathUtils.degToRad(patch.footDeg);
    legSpring.setHangPose(pose);
  },
  onMode: applyMode,
  onPose: selectManualPose,
});
tuningPanel.setCollapsed(true);

let fps = 0;
let hudFrames = 0;
let lastHudTime = performance.now();

function soleClearance(): number {
  puppet.root.updateMatrixWorld(true);
  const left = new THREE.Box3().setFromObject(puppet.bones.get('footL')!);
  const right = new THREE.Box3().setFromObject(puppet.bones.get('footR')!);
  return Math.min(left.min.y, right.min.y);
}

function updateHud(): void {
  refreshPracticePanel();
  const info = renderer.info.render;
  const stats = validation.stats;
  const motion = isPracticeMode(mode) ? jumpLocomotion.state : locomotion.state;
  const legSnap = legSpring.debugSnapshot();
  const sole = soleClearance();
  const barSnap = controlBar.debugSnapshot();
  const stringSnaps = strings.debugSnapshot();
  const maxTension = stringSnaps.reduce((m, s) => Math.max(m, s.tensionRatio), 0);
  const maxResidual = stringSnaps.reduce((m, s) => Math.max(m, s.maxResidual), 0);
  const gesture = mode === 'manual-intent' ? null : lastGesture;
  const gestureActive =
    mode === 'manual-intent'
      ? manualInput.kind
      : gesture?.active ?? 'none';
  const candidate =
    mode === 'manual-intent'
      ? manualInput.kind
      : gesture?.candidate ?? 'none';
  const scores = gesture
    ? `L <b>${gesture.scores.left.toFixed(2)}</b> · R <b>${gesture.scores.right.toFixed(2)}</b> · U <b>${gesture.scores.up.toFixed(2)}</b> · D <b>${gesture.scores.down.toFixed(2)}</b>`
    : '<b>--</b>';
  const gates = gesture
    ? `L:${gesture.gates.left ? 1 : 0} R:${gesture.gates.right ? 1 : 0} U:${gesture.gates.up ? 1 : 0} D:${gesture.gates.down ? 1 : 0}`
    : '--';
  const timers = gesture
    ? `enter <b>${gesture.enterTimer.toFixed(2)}</b> · release <b>${gesture.releaseTimer.toFixed(2)}</b> · cool <b>${gesture.cooldown.toFixed(2)}</b>`
    : '--';
  const pose =
    mode === 'manual-pose' ? ` · 姿态 <b>${manualPose.poseName}</b>` : '';
  const lines = [
    `骨骼 <b>${stats.bones}</b> · 必需 <b>18</b> · 可选 <b>${stats.bones - 18}</b>`,
    `木偶 <b>${stats.triangles.toLocaleString()}</b> 三角形 · <b>${stats.drawCalls}</b> draw · <b>${stats.materials}</b> 材质`,
    `模式 <b>${INPUT_MODE_LABELS[mode]}</b>${pose} · M0 <b>${STAGE_POSES[stagePose].label}</b> · 根 x <b>${motion.x.toFixed(2)}</b> · y <b>${motion.y.toFixed(2)}</b> · 意图 <b>${gestureActive}</b>`,
    `手势 候选 <b>${candidate}</b> · 分 ${scores}`,
    `门 <b>${gates}</b> · 计时 ${timers}`,
    `根速度 <b>${rootMotion.velocity.x.toFixed(2)}</b> / <b>${rootMotion.velocity.y.toFixed(2)}</b> · 加速度 <b>${rootMotion.acceleration.x.toFixed(2)}</b> / <b>${rootMotion.acceleration.y.toFixed(2)}</b>`,
    `腿弹簧 L <b>${legSnap.legs.L.pitchDeg.toFixed(1)}° / ${legSnap.legs.L.rollDeg.toFixed(1)}° / ${legSnap.legs.L.kneeDeg.toFixed(1)}° / ${legSnap.legs.L.footDeg.toFixed(1)}°</b> · R <b>${legSnap.legs.R.pitchDeg.toFixed(1)}° / ${legSnap.legs.R.rollDeg.toFixed(1)}° / ${legSnap.legs.R.kneeDeg.toFixed(1)}° / ${legSnap.legs.R.footDeg.toFixed(1)}°</b>`,
    `鞋底净空 <b>${sole.toFixed(3)}</b> m · 腿弹簧 <b>${legSpring.isEnabled ? '开' : '关'}</b>`,
    `提线板 倾 <b>${barSnap.tiltDeg.toFixed(1)}°</b> / 侧 <b>${barSnap.sideDeg.toFixed(1)}°</b> · 丝线 <b>${stringSnaps.length}</b> 根 · 最大张力比 <b>${maxTension.toFixed(3)}</b> · 残差 <b>${maxResidual.toExponential(1)}</b>`,
    `渲染 <b>${info.calls}</b> calls · <b>${info.triangles.toLocaleString()}</b> 三角形 · <b>${fps}</b> fps`,
    `手指 <b>${handsOn ? '开' : '关'}</b> · 腿部 <b>${legsOn ? '开' : '关'}</b> · 弹簧 <b>${springs.isEnabled ? '开' : '关'}</b> · <b>${paused ? '暂停' : '运行'}</b>`,
  ];

  if (driver.missingBones.length) {
    lines.push(`<span class="err">缺失骨骼: ${driver.missingBones.join(', ')}</span>`);
  }
  if (validation.errors.length) {
    lines.push(`<span class="err">自检: ${validation.errors[0]}</span>`);
  } else if (validation.warnings.length) {
    lines.push(`<span class="warn">提示: ${validation.warnings[0]}</span>`);
  }

  statsEl.innerHTML = lines.join('<br>');
}

function refreshPracticePanel(): void {
  if (!fingerPanel || !isPracticeMode(mode)) return;
  fingerPanel.update({
    mode, finger: fingerController.state, ready: source.isReady, paused,
    connection: connection.text, position: puppet.root.position.x,
  });
}

function setPaused(value: boolean): void {
  if (!value && isPracticeMode(mode) && document.hidden) return;
  paused = value;
  discardPracticeDelta = true;
  driver.setEnabled(!paused);
  practiceKeyboard.setEnabled(mode === 'finger-keyboard' && !paused);
  fingerController.suspend();
  jumpLocomotion.hold();
  practiceHeld = true;
  practiceAxis = 0;
  rootMotion.reset();
  if (paused) applyStatus('已暂停 · Esc 继续', 'warn');
  else applyConnectionStatus();
  refreshPracticePanel();
  updateHud();
}

function applyPracticePose(): void {
  for (const side of ['L', 'R'] as const) {
    const name = `upper_arm${side}`;
    const bone = puppet.bones.get(name)!;
    const rest = puppet.restQuaternions.get(name)!;
    practiceRotation.setFromAxisAngle(practiceAxisZ, side === 'L' ? -0.8 : 0.8);
    bone.quaternion.copy(rest).multiply(practiceRotation);
  }
}

function advancePractice(dt: number, now: number): boolean {
  if (paused || document.hidden || dt <= 0) return false;
  const finger = mode === 'finger-camera' ? fingerController.update(source.handSample, now) : null;
  if (finger && finger.phase !== 'tracking') {
    if (!practiceHeld) {
      jumpLocomotion.hold();
      rootMotion.reset();
    }
    practiceHeld = true;
    practiceAxis = 0;
    return false;
  }
  practiceHeld = false;
  if (finger) {
    puppet.root.position.set(followPalmX(puppet.root.position.x, finger.targetX, dt), 0.05, 0);
  } else {
    jumpLocomotion.update(dt, { ...practiceKeyboard.consume(), jumpPressed: false });
  }
  practiceAxis = puppet.root.position.x / PALM_CONTROL.stageRadius;
  practiceSeconds += dt;
  return true;
}

fingerPanel = new FingerPanel({
  container: mustElement('practice'), video: videoEl,
  onCamera: () => {
    if (mode !== 'finger-camera') applyMode('finger-camera');
    connection = { text: '正在加载识别模型并等待摄像头授权；也可随时切换键盘。', state: 'warn' };
    setPaused(false);
    source.start();
    refreshPracticePanel();
  },
  onKeyboard: () => applyMode('finger-keyboard'),
  onPause: () => setPaused(!paused),
  onDebug: () => applyMode('manual-intent'),
});

applyMode(mode);

window.addEventListener('keydown', (event) => {
  if (event.repeat || isTypingTarget(event.target)) return;
  if (isPracticeMode(mode)) {
    if (event.code === 'Escape') { event.preventDefault(); setPaused(!paused); }
    else if (event.code === 'KeyR') resetPose();
    else if (event.code === 'KeyM') cycleMode();
    return;
  }
  if (event.code === 'Space') {
    event.preventDefault();
    paused = !paused;
    driver.setEnabled(!paused);
    if (paused) {
      applyStatus('已暂停 · 空格继续', 'warn');
    } else {
      applyConnectionStatus();
    }
    updateHud();
    return;
  }

  if (mode === 'manual-pose') {
    const pose = MANUAL_POSE_KEYS[event.key];
    if (pose) {
      event.preventDefault();
      selectManualPose(pose);
      return;
    }
  }

  switch (event.key.toLowerCase()) {
    case 'r':
      resetPose();
      break;
    case 'm':
      cycleMode();
      break;
    case 'b':
      bonesHelper.visible = !bonesHelper.visible;
      flashStatus(`骨骼叠加 ${bonesHelper.visible ? '开' : '关'}`, 'ok');
      break;
    case 't': {
      const on = !springs.isEnabled;
      springs.setEnabled(on);
      legSpring.setEnabled(on && !legsOn);
      controlBar.setEnabled(on);
      strings.setEnabled(on);
      flashStatus(`弹簧骨骼 ${on ? '开' : '关'}`, 'ok');
      updateHud();
      break;
    }
    case 'h':
      handsOn = !handsOn;
      rebuildDriver();
      flashStatus(`手指驱动 ${handsOn ? '开' : '关'}`, 'ok');
      break;
    case 'l':
      legsOn = !legsOn;
      rebuildDriver();
      flashStatus(`腿部驱动 ${legsOn ? '开' : '关'}`, 'ok');
      break;
    case 'v':
      setClean(!document.body.classList.contains('clean'));
      break;
    default:
      break;
  }
});

window.addEventListener('resize', resizeStage);
window.addEventListener('blur', () => {
  if (isPracticeMode(mode) && (mode === 'finger-keyboard' || source.isReady)) setPaused(true);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && isPracticeMode(mode) && (mode === 'finger-keyboard' || source.isReady)) setPaused(true);
});
window.addEventListener('pagehide', () => source.stop());

const clock = new THREE.Clock();

function animate(now: number): void {
  requestAnimationFrame(animate);
  const frameDelta = Math.min(clock.getDelta(), 0.1);
  const dt = isPracticeMode(mode) && discardPracticeDelta ? 0 : frameDelta;
  discardPracticeDelta = false;
  const elapsed = clock.elapsedTime;

  if (!paused && stagePose === 'live') {
    let advancing = true;
    if (isPracticeMode(mode)) {
      advancing = advancePractice(dt, now);
    } else {
      let intent = noIntent;
      if (mode === 'manual-intent') intent = manualInput.intent;
      else {
        const pose = mode === 'manual-pose' ? manualPose.landmarks : source.frame.pose;
        const aspect = mode === 'manual-pose' ? 1 : source.aspect;
        lastGesture = recognizer.update(dt, pose, aspect);
        intent = lastGesture.intent;
      }
      locomotion.update(dt, intent);
    }
    if (advancing) {
      rootMotion.update(dt);
      if (isPracticeMode(mode)) applyPracticePose();
      else driver.update(dt, mode === 'camera' ? source.frame : emptyFrame);
      springs.update(dt, rootMotion);
      legSpring.update(dt, rootMotion);
      controlBar.update(dt, puppet.root.position, rootMotion);
      strings.update(dt);
    }
  } else if (stagePose !== 'live') {
    strings.update(dt);
  }

  stage.spot.target.position.set(puppet.root.position.x, puppet.root.position.y + 0.9, 0);
  stage.update(dt, elapsed);

  if (stageView === 'game' && !isPracticeMode(mode)) {
    camera.position.x = controls.target.x = puppet.root.position.x;
    camera.position.y = controls.target.y = puppet.root.position.y + 0.9;
    camera.lookAt(controls.target);
  }

  const height = puppet.root.position.y;
  const shadowScale = THREE.MathUtils.clamp(1 - height * 0.35, 0.72, 1);
  contactShadow.position.x = puppet.root.position.x;
  contactShadow.scale.setScalar(shadowScale);
  contactShadowMaterial.opacity = 0.85 * shadowScale;

  if (stageView === 'panorama' && !isPracticeMode(mode)) controls.update();
  if (isPracticeMode(mode)) {
    refreshPracticePanel();
    fingerPanel?.drawHand(mode === 'finger-camera' ? source.handSample : null, now);
  }
  renderer.info.reset();
  renderer.render(scene, camera);

  hudFrames += 1;
  if (now - lastHudTime >= 500) {
    fps = Math.round((hudFrames * 1000) / (now - lastHudTime));
    hudFrames = 0;
    lastHudTime = now;
    updateHud();
  }
}

updateHud();
requestAnimationFrame(animate);

declare global {
  interface Window {
    __PUPPET_DEBUG__?: Record<string, unknown>;
  }
}

window.__PUPPET_DEBUG__ = {
  scene,
  camera,
  renderer,
  controls,
  puppet,
  validation,
  springs,
  rootMotion,
  legSpring,
  controlBar,
  strings,
  stage,
  stagePanel,
  audio,
  source,
  locomotion,
  jumpLocomotion,
  fingerController,
  practiceKeyboard,
  setPaused,
  manualInput,
  manualPose,
  recognizer,
  get tuningPanel() {
    return tuningPanel;
  },
  get driver() {
    return driver;
  },
  get inputMode() {
    return mode;
  },
  get gesture() {
    return lastGesture;
  },
  get pose() {
    return manualPose.poseName;
  },
  setMode: (next: string) => {
    applyMode(parseInputMode(next));
    return mode;
  },
  setPose: (name: SyntheticPoseName) => {
    selectManualPose(name);
    return manualPose.poseName;
  },
  setIntent: (kind: GestureKind) => {
    setManualIntent(kind);
    return manualInput.kind;
  },
  setGestureTuning,
  setLocomotionTuning,
  setStageLook: (patch: Parameters<typeof stage.setLook>[0]) => {
    stage.setLook(patch);
    stagePanel.refresh();
    return stage.look;
  },
  setFollow: (follow: boolean) => {
    setStageView(follow ? 'game' : 'panorama');
    stagePanel.refresh();
    return stageView === 'game';
  },
  setStageView: (view: StageView) => { setStageView(view); stagePanel.refresh(); },
  setStageAspect: (aspect: StageAspect) => { stageAspect = aspect; resizeStage(); stagePanel.refresh(); },
  setStagePose,
  getState: () => ({
    mode,
    follow: stageView === 'game',
    stageView,
    stageAspect,
    stagePose,
    stageLook: { ...stage.look },
    active:
      mode === 'manual-intent'
        ? manualInput.kind
        : lastGesture?.active ?? 'none',
    candidate: lastGesture?.candidate ?? 'none',
    scores: lastGesture?.scores ?? null,
    gates: lastGesture?.gates ?? null,
    enterTimer: lastGesture?.enterTimer ?? 0,
    releaseTimer: lastGesture?.releaseTimer ?? 0,
    pose: manualPose.poseName,
    manualIntent: manualInput.kind,
    root: mode === 'finger-camera'
      ? { x: puppet.root.position.x, y: puppet.root.position.y, vx: rootMotion.velocity.x, vy: 0, grounded: true }
      : mode === 'finger-keyboard' ? jumpLocomotion.state : locomotion.state,
    finger: fingerController.state,
    practice: { seconds: practiceSeconds, axisX: practiceAxis, held: practiceHeld },
    rootMotion: rootMotion.snapshot(),
    legSpring: legSpring.debugSnapshot(),
    soleY: soleClearance(),
    controlBar: controlBar.debugSnapshot(),
    strings: strings.debugSnapshot(),
    paused,
    gestureTuning: recognizer.settings,
    locomotionTuning: locomotion.settings,
    source: { ready: source.isReady, aspect: source.aspect },
  }),
  resetPose,
};
