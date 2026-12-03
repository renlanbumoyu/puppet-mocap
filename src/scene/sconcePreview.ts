import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { createGildedSconce, type SconceSurface } from './GildedSconce';
import './sconcePreview.css';

type ViewPreset = 'front' | 'quarter' | 'detail';
type CameraPose = { position: THREE.Vector3; target: THREE.Vector3 };
type PreviewHandle = {
  asset: ReturnType<typeof createGildedSconce>;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
};

const previewWindow = window as Window & { __SCONCE_PREVIEW__?: PreviewHandle };
const numberFormat = new Intl.NumberFormat('zh-CN');
const viewNames: Record<ViewPreset, string> = {
  front: '正面视角', quarter: '三分之四视角', detail: '雕饰近景',
};
const surfaceNotes: Record<SconceSurface, string> = {
  gilded: '检查金属反射、雕饰层次与表面粗糙度。',
  clay: '剥离金属反射，检查形体与凹凸；暂时停用烛光。',
  wireframe: '检查真实网格拓扑与曲面密度；暂时停用烛光。',
};

function element<T extends HTMLElement = HTMLElement>(selector: string): T {
  const result = document.querySelector<T>(selector);
  if (!result) throw new Error(`预览界面缺少元素：${selector}`);
  return result;
}

function setPressed(button: HTMLButtonElement, pressed: boolean): void {
  button.setAttribute('aria-pressed', String(pressed));
}

function paintRange(input: HTMLInputElement, output: HTMLOutputElement, text: string): void {
  const progress = (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min));
  input.style.setProperty('--range-progress', `${progress * 100}%`);
  input.setAttribute('aria-valuetext', text);
  output.value = text;
}

// Only the wall and its restrained moulding belong to this environment, never to the asset.
function createBackdrop(): { group: THREE.Group; dispose: () => void } {
  const group = new THREE.Group();
  group.name = 'Studio / plaster mounting wall';
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  let seed = 7439;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const grain = seed / 4294967296;
      const mottle = Math.sin(x * 0.13 + Math.sin(y * 0.08)) * Math.sin(y * 0.15);
      const value = Math.round(192 + (grain - 0.5) * 24 + mottle * 7);
      const index = (y * size + x) * 4;
      pixels[index] = pixels[index + 1] = pixels[index + 2] = value;
      pixels[index + 3] = 255;
    }
  }
  const plaster = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  plaster.wrapS = plaster.wrapT = THREE.RepeatWrapping;
  plaster.repeat.set(9, 7);
  plaster.magFilter = THREE.LinearFilter;
  plaster.minFilter = THREE.LinearMipmapLinearFilter;
  plaster.generateMipmaps = true;
  plaster.needsUpdate = true;
  const wallMaterial = new THREE.MeshStandardMaterial({
    color: '#28392f', roughness: 0.98, metalness: 0,
    map: plaster, bumpMap: plaster, bumpScale: 0.008,
  });
  const trimMaterial = new THREE.MeshStandardMaterial({ color: '#344236', roughness: 0.85 });
  const planeGeometry = new THREE.PlaneGeometry(10, 8);
  const trimGeometry = new THREE.BoxGeometry(1, 1, 1);
  const wall = new THREE.Mesh(planeGeometry, wallMaterial);
  wall.position.set(0, 1.2, -0.06);
  wall.receiveShadow = true;
  group.add(wall);
  const trim = (x: number, y: number, width: number, height: number): void => {
    const rail = new THREE.Mesh(trimGeometry, trimMaterial);
    rail.position.set(x, y, -0.04);
    rail.scale.set(width, height, 0.025);
    rail.castShadow = rail.receiveShadow = true;
    group.add(rail);
  };
  for (const x of [-1.52, 1.52]) trim(x, 1.08, 0.032, 3.3);
  for (const y of [-0.57, 2.73]) trim(0, y, 3.07, 0.032);
  return {
    group,
    dispose: () => {
      planeGeometry.dispose();
      trimGeometry.dispose();
      wallMaterial.dispose();
      trimMaterial.dispose();
      plaster.dispose();
      group.clear();
    },
  };
}

function createEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    return pmrem.fromScene(room, 0.035);
  } finally {
    room.dispose();
    pmrem.dispose();
  }
}

function mountPreview(): () => void {
  const disposal: (() => void)[] = [];
  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (let i = disposal.length - 1; i >= 0; i--) disposal[i]();
  };

  try {
    const container = element('#render-surface');
    const message = element('#stage-message');
    const status = element('#render-status');
    const viewName = element('#view-name');
    const surfaceDescription = element('#surface-description');
    const viewButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-view]')];
    const surfaceButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-surface]')];
    const turntableButton = element<HTMLButtonElement>('#turntable');
    const flameButton = element<HTMLButtonElement>('#flame-toggle');
    const wallButton = element<HTMLButtonElement>('#wall-toggle');
    const candleInput = element<HTMLInputElement>('#candle-intensity');
    const candleOutput = element<HTMLOutputElement>('#candle-output');
    const exposureInput = element<HTMLInputElement>('#exposure');
    const exposureOutput = element<HTMLOutputElement>('#exposure-output');
    const wallNote = element('#wall-note');
    const sceneTriangles = element('#scene-triangles');
    const sceneCalls = element('#scene-calls');
    const fpsOutput = element('#fps');
    const events = new AbortController();
    const eventOptions = { signal: events.signal };
    disposal.push(() => events.abort());
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    disposal.push(() => { renderer.dispose(); renderer.domElement.remove(); });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.VSMShadowMap;
    // One reset per displayed frame, not per shadow/blur/transmission render pass.
    renderer.info.autoReset = false;
    renderer.domElement.tabIndex = 0;
    renderer.domElement.setAttribute('aria-label', '可旋转的鎏金剧院壁灯；拖拽旋转，滚轮缩放，方向键平移');
    renderer.domElement.setAttribute('aria-describedby', 'orbit-hint');
    renderer.domElement.textContent = '交互式三维壁灯预览';
    container.append(renderer.domElement);

    const scene = new THREE.Scene();
    scene.name = 'Independent sconce asset studio';
    scene.background = new THREE.Color('#1b2720');
    const environment = createEnvironment(renderer);
    scene.environment = environment.texture;
    scene.environmentIntensity = 0.65;
    disposal.push(() => { scene.environment = null; environment.dispose(); });
    const camera = new THREE.PerspectiveCamera(39, 1, 0.035, 40);
    const controls = new OrbitControls(camera, renderer.domElement);
    disposal.push(() => controls.dispose());
    controls.enableDamping = !reducedMotion.matches;
    controls.dampingFactor = 0.075;
    controls.minDistance = 0.6;
    controls.maxDistance = 9;
    controls.minPolarAngle = 0.06;
    controls.maxPolarAngle = Math.PI - 0.06;
    controls.rotateSpeed = 0.65;
    controls.zoomSpeed = 0.7;
    controls.panSpeed = 0.65;
    controls.autoRotate = false;
    controls.autoRotateSpeed = 0.45;
    controls.listenToKeyEvents(renderer.domElement);

    const asset = createGildedSconce();
    disposal.push(() => asset.dispose());
    scene.add(asset.group);
    const backdrop = createBackdrop();
    scene.add(backdrop.group);
    disposal.push(backdrop.dispose);
    const bounds = new THREE.Box3().setFromObject(asset.group);
    const center = bounds.getCenter(new THREE.Vector3());
    const corners: THREE.Vector3[] = [];
    for (const x of [bounds.min.x, bounds.max.x]) {
      for (const y of [bounds.min.y, bounds.max.y]) {
        for (const z of [bounds.min.z, bounds.max.z]) corners.push(new THREE.Vector3(x, y, z));
      }
    }

    RectAreaLightUniformsLib.init();
    const softbox = (color: THREE.ColorRepresentation, intensity: number, width: number, height: number, position: THREE.Vector3): void => {
      const light = new THREE.RectAreaLight(color, intensity, width, height);
      light.position.copy(position);
      light.lookAt(0, 1.05, 0.3);
      scene.add(light);
    };
    softbox('#fff0db', 5.5, 2.8, 3.5, new THREE.Vector3(-2.6, 3.2, 3.1));
    softbox('#e0e9ff', 2.8, 2.2, 3.5, new THREE.Vector3(3, 2.1, 2));
    softbox('#ffdfaf', 3.5, 2.5, 1.5, new THREE.Vector3(0.6, 3.6, -1.7));
    const key = new THREE.DirectionalLight('#fff1d9', 1.9);
    key.position.set(-3, 4.8, 4);
    key.target.position.set(0, 1, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -2.7, right: 2.7, top: 2.7, bottom: -2.7, near: 0.5, far: 12 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.bias = -0.00015;
    key.shadow.normalBias = 0.008;
    key.shadow.radius = 4;
    key.shadow.blurSamples = 8;
    scene.add(key, key.target);
    disposal.push(() => key.shadow.dispose());
    const rearFill = new THREE.DirectionalLight('#d8e3e7', 0.7);
    rearFill.position.set(1.5, 2.3, -3);
    rearFill.target.position.copy(center);
    scene.add(rearFill, rearFill.target);
    // Three unshadowed local lights keep candle lighting independent of asset topology.
    const candleLights: THREE.PointLight[] = asset.flamePositions.slice(0, 3).map((position: THREE.Vector3) => {
      const light = new THREE.PointLight('#ffb15f', 1.2, 1.7, 2);
      light.position.copy(asset.group.localToWorld(position.clone())).add(new THREE.Vector3(0, 0.018, 0.035));
      scene.add(light);
      return light;
    });

    element('#asset-triangles').textContent = numberFormat.format(asset.metrics.triangles);
    element('#asset-calls').textContent = numberFormat.format(asset.metrics.drawCalls);
    element('#asset-materials').textContent = numberFormat.format(asset.metrics.materials);

    let surface: SconceSurface = 'gilded';
    let lit = true;
    let candleIntensity = 1;
    let wallEnabled = true;
    let activeView: ViewPreset | null = 'quarter';
    let transition: {
      fromTarget: THREE.Vector3;
      fromOrbit: THREE.Spherical;
      toOrbit: THREE.Spherical;
      to: CameraPose;
      started: number;
    } | null = null;
    const transitionOrbit = new THREE.Spherical();
    let renderWidth = 0;
    let renderHeight = 0;
    let lastTimestamp: number | null = null;
    let elapsed = 0;
    let lastStatsTime = -Infinity;
    let frameDurationSum = 0;
    const frameSamples: { time: number; duration: number }[] = [];

    const fitPose = (preset: ViewPreset): CameraPose => {
      const direction = new THREE.Vector3(preset === 'front' ? 0 : 0.46, preset === 'front' ? 0.025 : 0.09, 1).normalize();
      const target = preset === 'detail' ? new THREE.Vector3(0.08, 1.38, 0.42) : center.clone();
      const halfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
      let distance: number;
      if (preset === 'detail') {
        distance = 1.18 / (2 * halfFov * Math.min(camera.aspect, 1)) + 0.2;
      } else {
        // Project all bounds corners into the chosen camera axes, including depth.
        const right = new THREE.Vector3().crossVectors(camera.up, direction).normalize();
        const up = new THREE.Vector3().crossVectors(direction, right).normalize();
        distance = 0;
        for (const corner of corners) {
          const offset = corner.clone().sub(target);
          distance = Math.max(distance, offset.dot(direction) + Math.max(
            Math.abs(offset.dot(up)) / halfFov,
            Math.abs(offset.dot(right)) / (halfFov * camera.aspect),
          ));
        }
        distance *= 1.07;
      }
      return { position: target.clone().addScaledVector(direction, distance), target };
    };

    const applyPose = (pose: CameraPose): void => {
      camera.position.copy(pose.position);
      controls.target.copy(pose.target);
      controls.update(0);
    };
    const markView = (preset: ViewPreset | null): void => {
      activeView = preset;
      viewButtons.forEach((button) => setPressed(button, button.dataset.view === preset));
      viewName.textContent = preset ? viewNames[preset] : controls.autoRotate ? '缓慢转台' : '自由视角';
    };
    const setTurntable = (enabled: boolean): void => {
      controls.autoRotate = enabled;
      setPressed(turntableButton, enabled);
      if (enabled) { transition = null; markView(null); }
      else if (!activeView) viewName.textContent = '自由视角';
    };
    const selectView = (preset: ViewPreset, animate = true): void => {
      setTurntable(false);
      // Flush residual orbit/pan damping before starting an absolute camera preset.
      controls.enableDamping = false;
      controls.update(0);
      controls.enableDamping = !reducedMotion.matches;
      const to = fitPose(preset);
      markView(preset);
      if (!animate || reducedMotion.matches) {
        transition = null;
        applyPose(to);
      } else {
        const fromOrbit = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
        const toOrbit = new THREE.Spherical().setFromVector3(to.position.clone().sub(to.target));
        // Travel around the asset by the shortest azimuth, never through its center.
        toOrbit.theta = fromOrbit.theta + Math.atan2(
          Math.sin(toOrbit.theta - fromOrbit.theta), Math.cos(toOrbit.theta - fromOrbit.theta),
        );
        transition = {
          fromTarget: controls.target.clone(), fromOrbit, toOrbit,
          to, started: performance.now(),
        };
      }
    };

    const syncLighting = (): void => {
      const inspecting = surface !== 'gilded';
      const burning = lit && candleIntensity > 0 && !inspecting;
      asset.setLit(burning);
      candleLights.forEach((light) => { light.visible = burning; });
      setPressed(flameButton, lit && !inspecting);
      flameButton.disabled = inspecting;
      flameButton.querySelector('span')!.textContent = inspecting ? '暂停' : lit ? '开启' : '关闭';
      candleInput.disabled = !lit || inspecting;
      paintRange(candleInput, candleOutput, `${Math.round(candleIntensity * 100)}%`);
    };
    const selectSurface = (mode: SconceSurface): void => {
      surface = mode;
      asset.setSurface(mode);
      surfaceButtons.forEach((button) => setPressed(button, button.dataset.surface === mode));
      surfaceDescription.textContent = surfaceNotes[mode];
      syncLighting();
    };
    const setExposure = (): void => {
      renderer.toneMappingExposure = Number(exposureInput.value);
      paintRange(exposureInput, exposureOutput, renderer.toneMappingExposure.toFixed(2));
    };
    const updateWall = (): void => {
      const offsetZ = camera.position.z - controls.target.z;
      const facingFront = offsetZ / camera.position.distanceTo(controls.target) > 0.24 && camera.position.z > 0.12;
      const visible = wallEnabled && facingFront;
      backdrop.group.visible = visible;
      const text = !wallEnabled ? '墙面已隐藏，可自由检查背板。' : !facingFront ? '侧后方视角 · 已自动隐藏墙面。' : '绕至侧后方时自动隐去墙面。';
      if (wallNote.textContent !== text) wallNote.textContent = text;
    };
    const syncWallButton = (): void => {
      setPressed(wallButton, wallEnabled);
      wallButton.querySelector('span')!.textContent = wallEnabled ? '显示' : '隐藏';
      updateWall();
    };

    const resize = (): void => {
      if (disposed) return;
      const rect = container.getBoundingClientRect();
      renderWidth = Math.round(rect.width);
      renderHeight = Math.round(rect.height);
      if (renderWidth < 1 || renderHeight < 1) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(renderWidth, renderHeight, false);
      camera.aspect = renderWidth / renderHeight;
      camera.updateProjectionMatrix();
      if (activeView) selectView(activeView, false);
      updateWall();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    disposal.push(() => observer.disconnect());
    window.addEventListener('resize', resize, eventOptions);

    const beginManualOrbit = (): void => {
      transition = null;
      setTurntable(false);
      markView(null);
    };
    controls.addEventListener('start', beginManualOrbit);
    disposal.push(() => controls.removeEventListener('start', beginManualOrbit));
    renderer.domElement.addEventListener('keydown', (event) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) beginManualOrbit();
    }, eventOptions);
    viewButtons.forEach((button) => button.addEventListener('click', () => selectView(button.dataset.view as ViewPreset), eventOptions));
    surfaceButtons.forEach((button) => button.addEventListener('click', () => selectSurface(button.dataset.surface as SconceSurface), eventOptions));
    turntableButton.addEventListener('click', () => setTurntable(!controls.autoRotate), eventOptions);
    flameButton.addEventListener('click', () => { lit = !lit; syncLighting(); }, eventOptions);
    candleInput.addEventListener('input', () => {
      candleIntensity = Number(candleInput.value) / 100;
      syncLighting();
    }, eventOptions);
    exposureInput.addEventListener('input', setExposure, eventOptions);
    wallButton.addEventListener('click', () => { wallEnabled = !wallEnabled; syncWallButton(); }, eventOptions);
    element<HTMLButtonElement>('#reset').addEventListener('click', () => {
      lit = true;
      candleIntensity = 1;
      candleInput.value = '100';
      exposureInput.value = '0.95';
      wallEnabled = true;
      selectSurface('gilded');
      setExposure();
      syncWallButton();
      selectView('quarter');
    }, eventOptions);
    reducedMotion.addEventListener('change', () => {
      controls.enableDamping = !reducedMotion.matches;
      if (reducedMotion.matches && transition) {
        applyPose(transition.to);
        transition = null;
      }
    }, eventOptions);
    document.addEventListener('visibilitychange', () => {
      lastTimestamp = null;
      frameSamples.length = 0;
      frameDurationSum = 0;
      lastStatsTime = -Infinity;
      fpsOutput.textContent = '—';
    }, eventOptions);
    window.addEventListener('pagehide', (event) => { if (!event.persisted) dispose(); }, eventOptions);
    renderer.domElement.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      renderer.setAnimationLoop(null);
      message.textContent = '图形上下文已中断，请刷新此页重新载入。';
      message.hidden = false;
      status.textContent = '渲染中断';
      fpsOutput.textContent = '—';
    }, eventOptions);

    const handle: PreviewHandle = { asset, renderer, scene, camera, controls };
    previewWindow.__SCONCE_PREVIEW__ = handle;
    disposal.push(() => {
      if (previewWindow.__SCONCE_PREVIEW__ === handle) delete previewWindow.__SCONCE_PREVIEW__;
      scene.clear();
    });
    selectSurface('gilded');
    setExposure();
    syncWallButton();
    resize();

    const frame = (timestamp: number): void => {
      if (disposed || document.hidden || renderWidth < 1 || renderHeight < 1) {
        lastTimestamp = null;
        return;
      }
      const rawDelta = lastTimestamp === null ? 0 : (timestamp - lastTimestamp) / 1000;
      lastTimestamp = timestamp;
      const delta = Math.min(rawDelta, 0.05);
      elapsed += delta;
      if (transition) {
        const t = THREE.MathUtils.clamp((timestamp - transition.started) / 650, 0, 1);
        const eased = t * t * (3 - 2 * t);
        controls.target.lerpVectors(transition.fromTarget, transition.to.target, eased);
        transitionOrbit.set(
          THREE.MathUtils.lerp(transition.fromOrbit.radius, transition.toOrbit.radius, eased),
          THREE.MathUtils.lerp(transition.fromOrbit.phi, transition.toOrbit.phi, eased),
          THREE.MathUtils.lerp(transition.fromOrbit.theta, transition.toOrbit.theta, eased),
        );
        camera.position.setFromSpherical(transitionOrbit).add(controls.target);
        if (t === 1) transition = null;
      }
      controls.update(delta);
      updateWall();
      asset.update(elapsed);
      candleLights.forEach((light, index) => {
        light.intensity = 1.2 * candleIntensity * (1 + Math.sin(elapsed * 7.1 + index * 2.4) * 0.035);
      });
      // Count internal shadow and transmission passes in the same displayed frame.
      renderer.info.reset();
      renderer.render(scene, camera);
      if (!message.hidden) { message.hidden = true; status.textContent = '实时渲染'; }

      if (rawDelta > 0) {
        frameSamples.push({ time: timestamp, duration: rawDelta });
        frameDurationSum += rawDelta;
      }
      while (frameSamples.length > 1 && frameSamples[0].time < timestamp - 2000) {
        frameDurationSum -= frameSamples.shift()!.duration;
      }
      if (timestamp - lastStatsTime >= 250) {
        sceneCalls.textContent = numberFormat.format(renderer.info.render.calls);
        sceneTriangles.textContent = numberFormat.format(renderer.info.render.triangles);
        fpsOutput.textContent = frameDurationSum > 0 ? (frameSamples.length / frameDurationSum).toFixed(1) : '—';
        lastStatsTime = timestamp;
      }
    };
    renderer.setAnimationLoop(frame);
    disposal.push(() => renderer.setAnimationLoop(null));
    return dispose;
  } catch (error) {
    dispose();
    throw error;
  }
}

try {
  const dispose = mountPreview();
  import.meta.hot?.dispose(dispose);
} catch (error) {
  console.error('Sconce preview could not start:', error);
  element('#stage-message').textContent = '三维预览未能启动，请确认浏览器支持 WebGL，并检查控制台中的错误。';
  element('#stage-message').hidden = false;
  element('#render-status').textContent = '载入失败';
}
