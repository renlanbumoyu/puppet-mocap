import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { catenaryDroop, solveCatenary } from './catenary';

export const STAGE_BOUNDS = {
  openingHalfWidth: 2.6,
  openingHeight: 3.5,
  floorY: 0,
  backZ: -1.5,
  frontZ: 2.5,
  prosceniumZ: 1.8,
} as const;

export const STAGE_PALETTE = {
  velvet: '#7a1f2b',
  velvetDark: '#571520',
  gold: '#c9a227',
  goldBright: '#e6c15a',
  wood: '#8a5a33',
  woodDark: '#5e3c20',
  plaster: '#e8dcc8',
  cycTop: '#b8863f',
  cycBottom: '#1c0f06',
  footlight: '#ffd9a0',
  spot: '#ffe6c0',
  gelRed: '#8e2433',
  gelAmber: '#f5a623',
} as const;

export interface StageLook {
  curtainOpen: number;
  spotIntensity: number;
  godRay: number;
  dust: number;
  footlight: number;
}

export const DEFAULT_LOOK: StageLook = {
  curtainOpen: 0.82,
  spotIntensity: 70,
  godRay: 0.045,
  dust: 0.6,
  footlight: 1.0,
};

export interface TheaterStage {
  group: THREE.Group;
  spot: THREE.SpotLight;
  look: StageLook;
  bounds: typeof STAGE_BOUNDS;
  setCurtain(open: number): void;
  setLook(patch: Partial<StageLook>): void;
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

const HAS_DOM = typeof document !== 'undefined';

function canvasTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): THREE.CanvasTexture | null {
  if (!HAS_DOM) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function rbox(
  w: number,
  h: number,
  d: number,
  material: THREE.Material,
  radius = 0.02,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new RoundedBoxGeometry(w, h, d, 3, Math.min(radius, Math.min(w, h, d) * 0.4)),
    material,
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function makeMaterials() {
  const velvet = new THREE.MeshPhysicalMaterial({
    color: STAGE_PALETTE.velvet,
    roughness: 0.92,
    metalness: 0,
    sheen: 0.6,
    sheenColor: new THREE.Color('#a03a34'),
    sheenRoughness: 0.7,
    side: THREE.DoubleSide,
  });
  const velvetDark = new THREE.MeshPhysicalMaterial({
    color: STAGE_PALETTE.velvetDark,
    roughness: 0.95,
    metalness: 0,
    sheen: 0.4,
    sheenColor: new THREE.Color('#6a2228'),
    sheenRoughness: 0.8,
    side: THREE.DoubleSide,
  });
  const gold = new THREE.MeshStandardMaterial({
    color: STAGE_PALETTE.gold,
    roughness: 0.34,
    metalness: 0.88,
  });
  const goldBright = new THREE.MeshStandardMaterial({
    color: STAGE_PALETTE.goldBright,
    roughness: 0.28,
    metalness: 0.9,
    emissive: new THREE.Color('#3a2c08'),
    emissiveIntensity: 0.4,
  });
  const plaster = new THREE.MeshStandardMaterial({
    color: STAGE_PALETTE.plaster,
    roughness: 0.9,
    metalness: 0,
  });
  const woodTex = canvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = STAGE_PALETTE.wood;
    ctx.fillRect(0, 0, w, h);
    const planks = 8;
    for (let i = 0; i < planks; i++) {
      const x = (i / planks) * w;
      const shade = 0.86 + ((i * 37) % 13) / 13 * 0.28;
      ctx.fillStyle = `rgba(${Math.round(94 * shade)}, ${Math.round(60 * shade)}, ${Math.round(32 * shade)}, 0.55)`;
      ctx.fillRect(x, 0, w / planks - 2, h);
      ctx.fillStyle = 'rgba(30, 18, 9, 0.6)';
      ctx.fillRect(x + w / planks - 2, 0, 2, h);
      for (let g = 0; g < 26; g++) {
        const gy = (g / 26) * h + ((i * 17 + g * 7) % 11);
        ctx.strokeStyle = `rgba(60, 38, 18, ${0.05 + ((g * 13) % 7) / 70})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 2, gy);
        ctx.bezierCurveTo(x + w / planks * 0.3, gy + 4, x + w / planks * 0.6, gy - 4, x + w / planks - 3, gy + 2);
        ctx.stroke();
      }
    }
  });
  if (woodTex) {
    woodTex.wrapS = THREE.RepeatWrapping;
    woodTex.wrapT = THREE.RepeatWrapping;
    woodTex.repeat.set(3, 2);
  }
  const wood = new THREE.MeshStandardMaterial({
    color: STAGE_PALETTE.wood,
    roughness: 0.72,
    metalness: 0.05,
    ...(woodTex ? { map: woodTex } : {}),
  });
  const cycTex = canvasTexture(32, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, STAGE_PALETTE.cycTop);
    grad.addColorStop(0.45, '#5e3a1e');
    grad.addColorStop(1, STAGE_PALETTE.cycBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w / 2, h * 0.62, 2, w / 2, h * 0.62, w * 0.9);
    glow.addColorStop(0, 'rgba(255, 224, 170, 0.22)');
    glow.addColorStop(1, 'rgba(255, 224, 170, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  });
  const cyc = new THREE.MeshBasicMaterial({
    color: cycTex ? '#ffffff' : STAGE_PALETTE.cycTop,
    toneMapped: true,
    fog: false,
    ...(cycTex ? { map: cycTex } : {}),
  });
  return { velvet, velvetDark, gold, goldBright, plaster, wood, cyc };
}

interface CurtainPanel {
  mesh: THREE.Mesh;
  side: number;
  phase: number;
  setOpen(open: number): void;
}

const CURTAIN_SEG_U = 22;
const CURTAIN_SEG_V = 44;
const CURTAIN_TOP = 3.42;
const CURTAIN_BOTTOM = 0.02;
const CURTAIN_Z = 1.55;
const CURTAIN_FOLDS = 9;

function curtainPoint(
  u: number,
  v: number,
  side: number,
  open: number,
  phase: number,
  out: THREE.Vector3,
): void {
  const width = THREE.MathUtils.lerp(2.62, 0.98, open);
  const xc = side * THREE.MathUtils.lerp(1.31, 2.12, open);
  const amp = 0.05 + 0.08 * open;
  const y = THREE.MathUtils.lerp(CURTAIN_TOP, CURTAIN_BOTTOM, u);
  const widthHere = width * (1 + 0.07 * u);
  let x = xc + (v - 0.5) * widthHere;
  x += side * 0.12 * open * (1 - u);
  const envelope = 0.5 + 0.5 * (1 - u);
  const fold = Math.sin(CURTAIN_FOLDS * Math.PI * v + phase);
  const bulge = Math.sin(Math.PI * u) * (1 - 0.4 * open);
  const z = CURTAIN_Z + amp * fold * envelope + 0.05 * bulge;
  out.set(x, y, z);
}

function makeCurtainPanel(
  side: number,
  phase: number,
  material: THREE.Material,
): CurtainPanel {
  const rows = CURTAIN_SEG_U + 1;
  const cols = CURTAIN_SEG_V + 1;
  const count = rows * cols;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const indices: number[] = [];
  const tmp = new THREE.Vector3();
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const idx = i * cols + j;
      uvs[idx * 2] = j / CURTAIN_SEG_V;
      uvs[idx * 2 + 1] = 1 - i / CURTAIN_SEG_U;
    }
  }
  for (let i = 0; i < CURTAIN_SEG_U; i++) {
    for (let j = 0; j < CURTAIN_SEG_V; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + j + 1;
      const d = i * cols + j + 1;
      indices.push(a, b, c, a, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  const setOpen = (open: number) => {
    const o = THREE.MathUtils.clamp(open, 0, 1);
    for (let i = 0; i < rows; i++) {
      const u = i / CURTAIN_SEG_U;
      for (let j = 0; j < cols; j++) {
        const v = j / CURTAIN_SEG_V;
        curtainPoint(u, v, side, o, phase, tmp);
        const idx = (i * cols + j) * 3;
        positions[idx] = tmp.x;
        positions[idx + 1] = tmp.y;
        positions[idx + 2] = tmp.z;
      }
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  };
  setOpen(DEFAULT_LOOK.curtainOpen);
  return { mesh, side, phase, setOpen };
}

function makeSwag(
  x0: number,
  x1: number,
  topY: number,
  z: number,
  material: THREE.Material,
  trimMaterial: THREE.Material,
): THREE.Group {
  const group = new THREE.Group();
  const span = x1 - x0;
  const cat = solveCatenary(span, span * 1.16);
  const segV = 26;
  const segU = 6;
  const rows = segU + 1;
  const cols = segV + 1;
  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices: number[] = [];
  const edgePoints: THREE.Vector3[] = [];
  for (let i = 0; i < rows; i++) {
    const u = i / segU;
    for (let j = 0; j < cols; j++) {
      const v = j / segV;
      const x = THREE.MathUtils.lerp(x0, x1, v);
      const droop = catenaryDroop((v - 0.5) * span, cat);
      const yBottom = topY - droop;
      const y = THREE.MathUtils.lerp(topY, yBottom, u);
      const fold = Math.sin(7 * Math.PI * v) * 0.02 * u;
      const idx = (i * cols + j) * 3;
      positions[idx] = x;
      positions[idx + 1] = y;
      positions[idx + 2] = z + fold;
      const uvIdx = (i * cols + j) * 2;
      uvs[uvIdx] = v;
      uvs[uvIdx + 1] = 1 - u;
      if (i === segU) edgePoints.push(new THREE.Vector3(x, y, z + fold));
    }
  }
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + j + 1;
      const d = i * cols + j + 1;
      indices.push(a, b, c, a, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  group.add(mesh);

  const edgeCurve = new THREE.CatmullRomCurve3(edgePoints);
  const trim = new THREE.Mesh(
    new THREE.TubeGeometry(edgeCurve, 40, 0.022, 6, false),
    trimMaterial,
  );
  group.add(trim);

  const tassel = new THREE.Group();
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), trimMaterial);
  const fringe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.05, 0.14, 10),
    trimMaterial,
  );
  fringe.position.y = -0.1;
  tassel.add(knot, fringe);
  tassel.position.set(x0, topY - 0.02, z + 0.02);
  group.add(tassel);
  return group;
}

function makeFootlight(
  x: number,
  z: number,
  gold: THREE.Material,
  glowTex: THREE.Texture | null,
): { group: THREE.Group; lens: THREE.Mesh; halo: THREE.Sprite | null } {
  const group = new THREE.Group();
  const housing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.062, 0.06, 12),
    gold,
  );
  housing.position.y = 0.03;
  housing.castShadow = true;
  const lensMat = new THREE.MeshStandardMaterial({
    color: STAGE_PALETTE.footlight,
    emissive: new THREE.Color(STAGE_PALETTE.footlight),
    emissiveIntensity: 2.2,
    roughness: 0.4,
    toneMapped: false,
  });
  const lens = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 10), lensMat);
  lens.position.y = 0.075;
  group.add(housing, lens);
  let halo: THREE.Sprite | null = null;
  if (glowTex) {
    const spriteMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: STAGE_PALETTE.footlight,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    halo = new THREE.Sprite(spriteMat);
    halo.scale.setScalar(0.42);
    halo.position.y = 0.08;
    group.add(halo);
  }
  group.position.set(x, 0, z);
  return { group, lens, halo };
}

export function createTheaterStage(initialLook: Partial<StageLook> = {}): TheaterStage {
  const look: StageLook = { ...DEFAULT_LOOK, ...initialLook };
  const group = new THREE.Group();
  group.name = 'theaterStage';
  const mats = makeMaterials();
  const disposables: Array<{ dispose(): void }> = [];
  const track = <T extends { dispose(): void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  // ---- 地板 + 台唇 ----
  const floor = rbox(6.0, 0.12, 4.3, mats.wood, 0.02);
  floor.position.set(0, -0.06, 0.45);
  floor.castShadow = false;
  group.add(floor);
  const apronTrim = rbox(6.0, 0.05, 0.06, mats.gold, 0.01);
  apronTrim.position.set(0, 0.005, 2.58);
  group.add(apronTrim);
  const floorBack = rbox(6.0, 0.12, 0.4, mats.wood, 0.02);
  floorBack.position.set(0, -0.06, -1.5);
  floorBack.castShadow = false;
  group.add(floorBack);

  // ---- 天幕 ----
  const cyc = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 4.4), mats.cyc);
  cyc.position.set(0, 2.0, -1.62);
  group.add(cyc);

  // ---- 台口壁柱 + 檐部 + 金拱 ----
  const pilasterH = 3.62;
  for (const side of [-1, 1]) {
    const x = side * 2.86;
    const shaft = rbox(0.5, pilasterH, 0.56, mats.plaster, 0.03);
    shaft.position.set(x, pilasterH / 2, STAGE_BOUNDS.prosceniumZ);
    group.add(shaft);
    const base = rbox(0.62, 0.22, 0.66, mats.gold, 0.03);
    base.position.set(x, 0.11, STAGE_BOUNDS.prosceniumZ);
    group.add(base);
    const capital = rbox(0.64, 0.2, 0.68, mats.gold, 0.03);
    capital.position.set(x, pilasterH - 0.05, STAGE_BOUNDS.prosceniumZ);
    group.add(capital);
    const rosette = new THREE.Mesh(
      new THREE.TorusGeometry(0.12, 0.032, 10, 20),
      mats.goldBright,
    );
    rosette.position.set(x, pilasterH - 0.05, STAGE_BOUNDS.prosceniumZ + 0.35);
    group.add(rosette);
    const rosetteCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 12, 10),
      mats.goldBright,
    );
    rosetteCore.position.copy(rosette.position);
    group.add(rosetteCore);
    const flute = rbox(0.06, pilasterH - 0.5, 0.04, mats.gold, 0.01);
    flute.position.set(x, pilasterH / 2, STAGE_BOUNDS.prosceniumZ + 0.29);
    group.add(flute);
  }
  const entablature = rbox(6.4, 0.46, 0.66, mats.plaster, 0.04);
  entablature.position.set(0, 3.85, STAGE_BOUNDS.prosceniumZ);
  group.add(entablature);
  const cornice = rbox(6.6, 0.1, 0.78, mats.gold, 0.02);
  cornice.position.set(0, 4.12, STAGE_BOUNDS.prosceniumZ);
  group.add(cornice);
  const lintelTrim = rbox(5.24, 0.07, 0.1, mats.goldBright, 0.01);
  lintelTrim.position.set(0, 3.52, STAGE_BOUNDS.prosceniumZ + 0.3);
  group.add(lintelTrim);

  const arch = new THREE.Mesh(
    new THREE.TorusGeometry(2.6, 0.055, 12, 80, Math.PI),
    mats.gold,
  );
  arch.scale.y = 0.16;
  arch.position.set(0, 3.5, STAGE_BOUNDS.prosceniumZ + 0.31);
  group.add(arch);
  const keystone = new THREE.Mesh(
    new THREE.SphereGeometry(0.11, 14, 12),
    mats.goldBright,
  );
  keystone.scale.set(1, 1.3, 0.7);
  keystone.position.set(0, 3.92, STAGE_BOUNDS.prosceniumZ + 0.33);
  group.add(keystone);

  for (const side of [-1, 1]) {
    const innerTrim = rbox(0.05, 3.5, 0.08, mats.goldBright, 0.01);
    innerTrim.position.set(side * 2.6, 1.75, STAGE_BOUNDS.prosceniumZ + 0.3);
    group.add(innerTrim);
  }

  // ---- 大幕（对开）----
  const curtains: CurtainPanel[] = [
    makeCurtainPanel(-1, 0.4, mats.velvet),
    makeCurtainPanel(1, 2.1, mats.velvet),
  ];
  for (const c of curtains) {
    c.setOpen(look.curtainOpen);
    group.add(c.mesh);
    track(c.mesh.geometry);
  }

  // ---- 侧幕 legs + 檐幕 border ----
  for (const side of [-1, 1]) {
    for (const z of [0.7, -0.35]) {
      const leg = makeCurtainPanel(side, z * 3, mats.velvetDark);
      leg.setOpen(1);
      leg.mesh.scale.set(0.34, 1, 1);
      leg.mesh.position.set(side * 1.62, 0, z - CURTAIN_Z);
      group.add(leg.mesh);
      track(leg.mesh.geometry);
    }
  }
  // ---- 垂花 swags ----
  const swagCount = 5;
  const swagSpan = 5.2 / swagCount;
  for (let i = 0; i < swagCount; i++) {
    const x0 = -2.6 + i * swagSpan;
    const swag = makeSwag(
      x0,
      x0 + swagSpan,
      3.34,
      1.72,
      mats.velvet,
      mats.goldBright,
    );
    group.add(swag);
  }
  const valanceBar = rbox(5.3, 0.08, 0.1, mats.gold, 0.01);
  valanceBar.position.set(0, 3.38, 1.72);
  group.add(valanceBar);

  // ---- 脚灯 ----
  const glowTex = canvasTexture(64, 64, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255, 226, 170, 0.9)');
    g.addColorStop(0.4, 'rgba(255, 200, 130, 0.35)');
    g.addColorStop(1, 'rgba(255, 200, 130, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  const footlights: Array<{ lens: THREE.Mesh; halo: THREE.Sprite | null }> = [];
  const footCount = 12;
  for (let i = 0; i < footCount; i++) {
    const x = THREE.MathUtils.lerp(-2.5, 2.5, i / (footCount - 1));
    const fl = makeFootlight(x, 2.4, mats.gold, glowTex);
    group.add(fl.group);
    footlights.push(fl);
  }
  const footLightA = new THREE.PointLight(STAGE_PALETTE.footlight, 4, 4.5, 2);
  footLightA.position.set(-1.6, 0.18, 2.2);
  const footLightB = new THREE.PointLight(STAGE_PALETTE.footlight, 4, 4.5, 2);
  footLightB.position.set(1.6, 0.18, 2.2);
  group.add(footLightA, footLightB);

  // ---- gel 染光 ----
  const gelRed = new THREE.PointLight(STAGE_PALETTE.gelRed, 5, 5, 2);
  gelRed.position.set(-2.3, 1.7, 0.4);
  const gelAmber = new THREE.PointLight(STAGE_PALETTE.gelAmber, 4, 5, 2);
  gelAmber.position.set(2.3, 1.9, 0.2);
  group.add(gelRed, gelAmber);

  // ---- 追光 ----
  const spot = new THREE.SpotLight(
    STAGE_PALETTE.spot,
    look.spotIntensity,
    0,
    0.36,
    0.7,
    1.5,
  );
  spot.position.set(0, 4.5, 2.9);
  spot.castShadow = true;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.camera.near = 1;
  spot.shadow.camera.far = 12;
  spot.shadow.bias = -0.0008;
  spot.shadow.normalBias = 0.02;
  const spotTarget = new THREE.Object3D();
  spotTarget.position.set(0, 0.9, 0);
  group.add(spotTarget);
  spot.target = spotTarget;
  group.add(spot);

  // ---- 体积光锥 ----
  const spotDir = new THREE.Vector3()
    .subVectors(spotTarget.position, spot.position)
    .normalize();
  const coneHeight = spot.position.distanceTo(spotTarget.position) + 0.6;
  const godRayMat = new THREE.MeshBasicMaterial({
    color: STAGE_PALETTE.spot,
    transparent: true,
    opacity: look.godRay,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
  const godRay = new THREE.Mesh(
    new THREE.ConeGeometry(1.75, coneHeight, 40, 1, true),
    godRayMat,
  );
  const godRayCoreMat = godRayMat.clone();
  godRayCoreMat.opacity = look.godRay * 1.3;
  const godRayCore = new THREE.Mesh(
    new THREE.ConeGeometry(0.95, coneHeight, 32, 1, true),
    godRayCoreMat,
  );
  const orient = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    spotDir.clone().negate(),
  );
  const coneCenter = spot.position
    .clone()
    .addScaledVector(spotDir, coneHeight * 0.5 - 0.3);
  for (const cone of [godRay, godRayCore]) {
    cone.quaternion.copy(orient);
    cone.position.copy(coneCenter);
    cone.renderOrder = 3;
    group.add(cone);
  }

  // ---- 尘埃 ----
  const dustCount = 240;
  const dustPos = new Float32Array(dustCount * 3);
  const dustSeed = new Float32Array(dustCount * 3);
  const dustAxis = spotDir.clone();
  const dustU = new THREE.Vector3(1, 0, 0)
    .cross(dustAxis)
    .normalize();
  const dustV = new THREE.Vector3().crossVectors(dustAxis, dustU).normalize();
  for (let i = 0; i < dustCount; i++) {
    dustSeed[i * 3] = Math.random();
    dustSeed[i * 3 + 1] = Math.random() * Math.PI * 2;
    dustSeed[i * 3 + 2] = 0.3 + Math.random() * 0.7;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    color: '#ffe9c8',
    size: 0.028,
    transparent: true,
    opacity: 0.55 * look.dust,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
    toneMapped: false,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  dust.renderOrder = 4;
  group.add(dust);

  const tmpVec = new THREE.Vector3();
  function updateDust(elapsed: number): void {
    for (let i = 0; i < dustCount; i++) {
      const t0 = dustSeed[i * 3];
      const ang0 = dustSeed[i * 3 + 1];
      const rad = dustSeed[i * 3 + 2];
      const t = (t0 + elapsed * 0.018 * (0.5 + rad)) % 1;
      const ang = ang0 + elapsed * 0.12 * rad;
      const radius = 1.7 * t * rad;
      tmpVec
        .copy(spot.position)
        .addScaledVector(dustAxis, t * coneHeight)
        .addScaledVector(dustU, Math.cos(ang) * radius)
        .addScaledVector(dustV, Math.sin(ang) * radius);
      dustPos[i * 3] = tmpVec.x;
      dustPos[i * 3 + 1] = tmpVec.y;
      dustPos[i * 3 + 2] = tmpVec.z;
    }
    dustGeo.attributes.position.needsUpdate = true;
  }
  updateDust(0);

  function applyLook(): void {
    spot.intensity = look.spotIntensity;
    godRayMat.opacity = look.godRay;
    godRayCoreMat.opacity = look.godRay * 1.3;
    dustMat.opacity = 0.55 * look.dust;
    dust.visible = look.dust > 0.01;
    const foot = look.footlight;
    footLightA.intensity = 4 * foot;
    footLightB.intensity = 4 * foot;
    for (const fl of footlights) {
      const m = fl.lens.material as THREE.MeshStandardMaterial;
      m.emissiveIntensity = 2.2 * foot;
      if (fl.halo) (fl.halo.material as THREE.SpriteMaterial).opacity = 0.5 * foot;
    }
  }
  applyLook();

  const setCurtain = (open: number) => {
    look.curtainOpen = THREE.MathUtils.clamp(open, 0, 1);
    for (const c of curtains) c.setOpen(look.curtainOpen);
  };

  const setLook = (patch: Partial<StageLook>) => {
    if (patch.curtainOpen !== undefined) setCurtain(patch.curtainOpen);
    if (patch.spotIntensity !== undefined) look.spotIntensity = patch.spotIntensity;
    if (patch.godRay !== undefined) look.godRay = patch.godRay;
    if (patch.dust !== undefined) look.dust = patch.dust;
    if (patch.footlight !== undefined) look.footlight = patch.footlight;
    applyLook();
  };

  const update = (dt: number, elapsed: number) => {
    if (!Number.isFinite(dt) || dt <= 0) return;
    updateDust(elapsed);
    const flicker = 1 + Math.sin(elapsed * 2.1) * 0.015 + Math.sin(elapsed * 5.3) * 0.01;
    spot.intensity = look.spotIntensity * flicker;
    godRayMat.opacity = look.godRay * flicker;
    godRayCoreMat.opacity = look.godRay * 1.3 * flicker;
  };

  const dispose = () => {
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
    });
    for (const d of disposables) d.dispose();
    for (const m of Object.values(mats)) {
      const mat = m as THREE.Material & { map?: THREE.Texture | null };
      if (mat.map) mat.map.dispose();
      mat.dispose();
    }
    godRayMat.dispose();
    godRayCoreMat.dispose();
    dustMat.dispose();
    if (glowTex) glowTex.dispose();
  };

  return {
    group,
    spot,
    look,
    bounds: STAGE_BOUNDS,
    setCurtain,
    setLook,
    update,
    dispose,
  };
}