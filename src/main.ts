import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  INPUT_MODE_LABELS,
  parseInputMode,
  type InputMode,
} from './debug/InputMode';
import { ManualInput } from './debug/ManualInput';
import { ManualPoseInput } from './debug/ManualPoseInput';
import { TuningPanel } from './debug/TuningPanel';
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
scene.fog = new THREE.Fog(0x0a0705, 12, 30);

const camera = new THREE.PerspectiveCamera(
  38,
  window.innerWidth / window.innerHeight,
  0.05,
  60,
);
const HOME_POSITION = new THREE.Vector3(0, 1.95, 9.8);
const HOME_TARGET = new THREE.Vector3(0, 1.75, 0);
camera.position.copy(HOME_POSITION);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(HOME_TARGET);
controls.enableDamping = true;
controls.dampingFactor = 0.065;
controls.minDistance = 1.2;
controls.maxDistance = 14;
controls.maxPolarAngle = Math.PI * 0.49;
controls.update();

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.32;
pmrem.dispose();

const hemi = new THREE.HemisphereLight(0xffe2c0, 0x2c1e16, 0.5);
scene.add(hemi);

const keyLight = new THREE.DirectionalLight(0xffd9a8, 2.2);
keyLight.position.set(2.6, 3.6, 2.6);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 9;
keyLight.shadow.camera.left = -2.4;
keyLight.shadow.camera.right = 2.4;
keyLight.shadow.camera.top = 2.8;
keyLight.shadow.camera.bottom = -1.2;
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

let followPuppet = false;
const stagePanel = new StagePanel({
  container: stagePanelEl,
  stage,
  renderer,
  controls,
  camera,
  home: { position: HOME_POSITION, target: HOME_TARGET },
  isFollow: () => followPuppet,
  setFollow: (follow) => {
    followPuppet = follow;
    if (!follow) {
      controls.target.copy(HOME_TARGET);
    }
  },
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

let mode = parseInputMode(params.get('input'));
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
  manualInput.clear();
  manualPose.clear(recognizer.settings);
  tuningPanel?.setPose('neutral');
  recognizer.reset();
  lastGesture = null;
  locomotion.reset();
  driver.reset();
  restoreRestPose();
  springs.reset();
  rootMotion.reset();
  legSpring.reset();
  controlBar.reset(puppet.root.position);
  strings.reset();
  flashStatus('已重置 · T-pose', 'ok');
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
    if (mode !== 'camera') return;
    connection = { text: '摄像头已连接 · 木偶跟随中', state: 'ok' };
    overlayEl.classList.add('hidden');
    if (!paused) applyConnectionStatus();
  },
  onProgress: (loaded, total) => {
    if (total > 0) {
      const pct = Math.min(100, Math.round((loaded / total) * 100));
      bootEl.textContent = `加载模型 ${pct}% · 等待摄像头`;
    }
  },
  onError: (message) => {
    if (mode !== 'camera') return;
    connection = { text: `${message} · 保持 T-pose`, state: 'err' };
    overlayEl.classList.add('hidden');
    if (!paused) applyConnectionStatus();
    console.warn(message);
  },
});

function applyMode(next: InputMode): void {
  mode = next;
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
  } else if (mode === 'manual-intent') {
    connection = { text: '手动意图测试 · 方向键控制', state: 'ok' };
    overlayEl.classList.add('hidden');
  } else {
    connection = { text: '手动姿态测试 · 面板/方向键选择姿态', state: 'ok' };
    overlayEl.classList.add('hidden');
  }

  if (!paused) applyConnectionStatus();
  updateHud();
}

function selectManualPose(name: SyntheticPoseName): void {
  if (mode !== 'manual-pose') applyMode('manual-pose');
  manualPose.setPose(name, recognizer.settings);
  tuningPanel?.setPose(name);
  updateHud();
}

function cycleMode(): void {
  const order: InputMode[] = ['camera', 'manual-intent', 'manual-pose'];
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
  const info = renderer.info.render;
  const stats = validation.stats;
  const motion = locomotion.state;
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
    `模式 <b>${INPUT_MODE_LABELS[mode]}</b>${pose} · 根 x <b>${motion.x.toFixed(2)}</b> · y <b>${motion.y.toFixed(2)}</b> · 意图 <b>${gestureActive}</b>`,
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

applyMode(mode);

window.addEventListener('keydown', (event) => {
  if (event.repeat) return;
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

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  strings.setResolution(window.innerWidth, window.innerHeight);
});

const clock = new THREE.Clock();
const followScratch = new THREE.Vector3();

function animate(now: number): void {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.1);
  const elapsed = clock.elapsedTime;

  if (!paused) {
    let intent = noIntent;
    if (mode === 'manual-intent') {
      intent = manualInput.intent;
    } else {
      const pose =
        mode === 'manual-pose' ? manualPose.landmarks : source.frame.pose;
      const aspect = mode === 'manual-pose' ? 1 : source.aspect;
      lastGesture = recognizer.update(dt, pose, aspect);
      intent = lastGesture.intent;
    }
    locomotion.update(dt, intent);
    rootMotion.update(dt);
    driver.update(dt, mode === 'camera' ? source.frame : emptyFrame);
    springs.update(dt, rootMotion);
    legSpring.update(dt, rootMotion);
    controlBar.update(dt, puppet.root.position, rootMotion);
    strings.update(dt);
  }

  stage.update(dt, elapsed);

  if (followPuppet) {
    followScratch.set(
      puppet.root.position.x,
      puppet.root.position.y + 0.85,
      puppet.root.position.z,
    );
    followScratch.sub(controls.target).multiplyScalar(0.08);
    controls.target.add(followScratch);
    camera.position.add(followScratch);
  }

  const height = puppet.root.position.y;
  const shadowScale = THREE.MathUtils.clamp(1 - height * 0.35, 0.72, 1);
  contactShadow.position.x = puppet.root.position.x;
  contactShadow.scale.setScalar(shadowScale);
  contactShadowMaterial.opacity = 0.85 * shadowScale;

  controls.update();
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
    followPuppet = follow;
    stagePanel.refresh();
    return followPuppet;
  },
  getState: () => ({
    mode,
    follow: followPuppet,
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
    root: locomotion.state,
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
