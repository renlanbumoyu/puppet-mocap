import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { catenaryDroop, solveCatenary } from './catenary';
import { createWoodSurface, WOOD_TILE } from './WoodSurface';
import { createVelvetSurface, VELVET_TILE } from './VelvetSurface';
import { createStageArchitecture } from './StageArchitecture';
import { drawTheaterBackdrop } from './TheaterBackdrop';
import {
  STAGE_BOUNDS, CURTAIN_LAYOUT, STAGE_BLOCKS, SIDE_CURTAINS, spotFootprint, WU_PER_U,
} from './StageLayout';

export const STAGE_PALETTE = {
  velvet: '#7a1f2b',
  velvetDark: '#571520',
  gold: '#c9a227',
  goldBright: '#e6c15a',
  wood: '#8a5a33',
  woodDark: '#5e3c20',
  plaster: '#e8dcc8',
  cycTop: '#101b27',
  cycBottom: '#232c29',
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
  curtainOpen: 1,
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

function canvasTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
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

function makeMaterials() {
  const velvetSurface = createVelvetSurface();
  const velvet = new THREE.MeshPhysicalMaterial({
    ...velvetSurface,
    color: STAGE_PALETTE.velvet,
    roughness: 0.92,
    metalness: 0,
    sheen: 0.6,
    sheenColor: new THREE.Color('#a03a34'),
    sheenRoughness: 0.7,
    side: THREE.DoubleSide,
  });
  const velvetDark = new THREE.MeshPhysicalMaterial({
    ...velvetSurface,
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
  const architecture = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.58,
  });
  const wood = new THREE.MeshStandardMaterial({
    ...createWoodSurface(),
    roughness: 1,
    metalness: 0,
  });
  const cycTex = canvasTexture(2048, 1024, drawTheaterBackdrop);
  const cyc = new THREE.MeshBasicMaterial({
    color: cycTex ? '#ffffff' : STAGE_PALETTE.cycTop,
    toneMapped: true,
    fog: false,
    ...(cycTex ? { map: cycTex } : {}),
  });
  return { velvet, velvetDark, gold, goldBright, architecture, wood, cyc };
}

interface CurtainPanel {
  mesh: THREE.Mesh;
  side: number;
  phase: number;
  setOpen(open: number): void;
}

const CURTAIN_SEG_U = 22;
const CURTAIN_SEG_V = 44;
const CURTAIN_FOLDS = 9;

function curtainPoint(
  u: number,
  v: number,
  side: number,
  open: number,
  phase: number,
  gathered: boolean,
  out: THREE.Vector3,
): void {
  const width = THREE.MathUtils.lerp(CURTAIN_LAYOUT.closedWidth, CURTAIN_LAYOUT.openWidth, open);
  const xc = side * THREE.MathUtils.lerp(CURTAIN_LAYOUT.closedCenter, CURTAIN_LAYOUT.openCenter, open);
  const y = THREE.MathUtils.lerp(CURTAIN_LAYOUT.top, CURTAIN_LAYOUT.bottom, u);
  if (gathered) {
    const inward = side < 0 ? v : 1 - v;
    const waist = Math.pow(Math.sin(Math.PI * Math.pow(u, 1.55)), 4);
    const rowWidth = width * (1 - 0.62 * open * waist);
    const x = xc + side * (width / 2 - inward * rowWidth);
    const edge = Math.sin(Math.PI * inward);
    const angle = Math.PI * 2 * (5 * inward + 0.16 * open * Math.sin(Math.PI * u));
    const pleat = 0.82 * Math.sin(angle) + 0.18 * Math.sin(2 * angle);
    const amplitude = CURTAIN_LAYOUT.depth * 0.4 * (0.72 + 0.28 * open)
      * (0.75 + 0.25 * Math.sin(Math.PI * u)) * (1 - 0.65 * open * waist);
    const z = CURTAIN_LAYOUT.z + amplitude * edge * pleat
      + CURTAIN_LAYOUT.depth * 0.025 * Math.sin(Math.PI * u);
    const hem = 0.1 * open * Math.pow(u, 12) * edge * edge;
    out.set(x, y + hem, z);
    return;
  }
  const x = xc + (v - 0.5) * width;
  // Fade folds at both hems so the closed panels meet at the same depth.
  const amp = CURTAIN_LAYOUT.depth * (0.12 + 0.3 * open);
  const envelope = 1 - 0.5 * u;
  const fold = Math.sin(CURTAIN_FOLDS * Math.PI * v + phase) * Math.sin(Math.PI * v);
  const bulge = CURTAIN_LAYOUT.depth * 0.04 * Math.sin(Math.PI * u) * (1 - 0.4 * open);
  const z = CURTAIN_LAYOUT.z + amp * fold * envelope + bulge;
  out.set(x, y, z);
}

function makeCurtainPanel(
  side: number,
  phase: number,
  material: THREE.Material,
  segU = CURTAIN_SEG_U,
  segV = CURTAIN_SEG_V,
  gathered = true,
): CurtainPanel {
  const rows = segU + 1;
  const cols = segV + 1;
  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices: number[] = [];
  const tmp = new THREE.Vector3();
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const idx = i * cols + j;
      // Keep rest-fabric coordinates fixed while the procedural gathering compresses the panel.
      uvs[idx * 2] = j / segV * CURTAIN_LAYOUT.closedWidth / VELVET_TILE.width;
      uvs[idx * 2 + 1] = (1 - i / segU) * (CURTAIN_LAYOUT.top - CURTAIN_LAYOUT.bottom) / VELVET_TILE.height;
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
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  let previousOpen = NaN;
  const setOpen = (open: number) => {
    const o = Number.isFinite(open) ? THREE.MathUtils.clamp(open, 0, 1) : DEFAULT_LOOK.curtainOpen;
    if (o === previousOpen) return;
    previousOpen = o;
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        curtainPoint(i / segU, j / segV, side, o, phase, gathered, tmp);
        const idx = (i * cols + j) * 3;
        positions[idx] = tmp.x;
        positions[idx + 1] = tmp.y;
        positions[idx + 2] = tmp.z;
      }
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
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
  const segU = 16;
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
      const fold = Math.sin(7 * Math.PI * v) * 0.02 * u
        + 0.09 * Math.sin(Math.PI * v) * Math.sin(Math.PI * u) * Math.sin(6 * Math.PI * u);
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
  const trimParts = [
    new THREE.TubeGeometry(edgeCurve, 40, 0.022, 6, false),
    new THREE.SphereGeometry(0.05, 12, 10).translate(x0, topY - 0.02, z + 0.02),
    new THREE.CylinderGeometry(0.035, 0.05, 0.14, 10).translate(x0, topY - 0.12, z + 0.02),
  ];
  const trim = new THREE.Mesh(mergeGeometries(trimParts)!, trimMaterial);
  trimParts.forEach((part) => part.dispose());
  group.add(trim);
  return group;
}

const FOOTLIGHT_COUNT = 16;
const FOOTLIGHT_HALO_SIZE = 0.42;

interface FootlightResources {
  housing: THREE.BufferGeometry;
  lens: THREE.BufferGeometry;
  lensMaterial: THREE.MeshStandardMaterial;
  halo: { geometry: THREE.BufferGeometry; material: THREE.ShaderMaterial } | null;
}

function makeFootlightBank(side: number, gold: THREE.Material, shared: FootlightResources): THREE.Group {
  const group = new THREE.Group();
  group.name = side < 0 ? 'footlights-left' : 'footlights-right';
  const count = FOOTLIGHT_COUNT / 2;
  const halfWidth = 3.4 * WU_PER_U;
  group.position.set(side * halfWidth * count / (FOOTLIGHT_COUNT - 1), 0, 1.5 * WU_PER_U);
  const housing = new THREE.InstancedMesh(shared.housing, gold, count);
  housing.name = 'footlight-housing';
  const lens = new THREE.InstancedMesh(shared.lens, shared.lensMaterial, count);
  lens.name = 'footlight-lens';
  group.add(housing, lens);
  const halo = shared.halo ? new THREE.InstancedMesh(shared.halo.geometry, shared.halo.material, count) : null;
  const haloCenters = new THREE.Box3();
  if (halo) {
    halo.name = 'footlight-halo';
    group.add(halo);
  }
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const index = i + (side < 0 ? 0 : count);
    const x = THREE.MathUtils.lerp(-halfWidth, halfWidth, index / (FOOTLIGHT_COUNT - 1)) - group.position.x;
    housing.setMatrixAt(i, matrix.makeTranslation(x, 0.03, 0));
    lens.setMatrixAt(i, matrix.makeTranslation(x, 0.075, 0));
    if (halo) {
      matrix.makeScale(FOOTLIGHT_HALO_SIZE, FOOTLIGHT_HALO_SIZE, FOOTLIGHT_HALO_SIZE);
      matrix.setPosition(x, 0.08, 0);
      halo.setMatrixAt(i, matrix);
      haloCenters.expandByPoint(point.set(x, 0.08, 0));
    }
  }
  for (const mesh of [housing, lens, halo]) {
    if (!mesh) continue;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
  }
  // Billboard corners rotate outside the flat source quad's box.
  if (halo) halo.boundingBox!.copy(haloCenters).expandByScalar(FOOTLIGHT_HALO_SIZE * Math.SQRT1_2);
  return group;
}

// Source transforms must be identity before fitting.
function fitBounds(object: THREE.Object3D, center: readonly number[], size: readonly number[]): void {
  const box = new THREE.Box3().setFromObject(object);
  const sourceCenter = box.getCenter(new THREE.Vector3());
  const sourceSize = box.getSize(new THREE.Vector3());
  object.scale.set(size[0] / sourceSize.x, size[1] / sourceSize.y, size[2] / sourceSize.z);
  object.position.set(center[0], center[1], center[2]).sub(sourceCenter.multiply(object.scale));
}

function setStaticVelvetUV(mesh: THREE.Mesh): void {
  mesh.updateWorldMatrix(true, false);
  const position = mesh.geometry.getAttribute('position');
  const normal = mesh.geometry.getAttribute('normal');
  const uv = mesh.geometry.getAttribute('uv');
  const box = mesh.geometry instanceof THREE.BoxGeometry;
  const point = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    uv.setXY(i,
      (box && normal.getX(i) !== 0 ? point.z : point.x) / VELVET_TILE.width,
      (box && normal.getY(i) !== 0 ? point.z : point.y) / VELVET_TILE.height);
  }
}

export function createTheaterStage(initialLook: Partial<StageLook> = {}): TheaterStage {
  const look: StageLook = { ...DEFAULT_LOOK, ...initialLook };
  look.curtainOpen = Number.isFinite(look.curtainOpen)
    ? THREE.MathUtils.clamp(look.curtainOpen, 0, 1) : DEFAULT_LOOK.curtainOpen;
  const group = new THREE.Group();
  group.name = 'theaterStage';
  const mats = makeMaterials();

  for (const block of STAGE_BLOCKS) {
    if (block.kind !== 'floor' && block.kind !== 'cyc') {
      group.add(createStageArchitecture(block, mats.architecture));
      continue;
    }
    const material = block.kind === 'floor' ? mats.wood : mats.cyc;
    const geometry = new THREE.BoxGeometry(...block.size);
    if (block.kind === 'floor') {
      const position = geometry.getAttribute('position');
      const normal = geometry.getAttribute('normal');
      const uv = geometry.getAttribute('uv');
      for (let i = 0; i < position.count; i++) {
        const across = position.getX(i) + block.size[0] / 2;
        const fromFront = block.size[2] / 2 - position.getZ(i);
        const fromTop = position.getY(i) - block.size[1] / 2;
        const side = normal.getX(i) !== 0;
        uv.setXY(i,
          (side ? fromFront : across) / WOOD_TILE.width,
          (normal.getY(i) !== 0 ? fromFront : fromTop + (side ? 0 : fromFront)) / WOOD_TILE.depth);
      }
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = block.name;
    mesh.position.set(...block.center);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  const curtains = [makeCurtainPanel(-1, 0.4, mats.velvet), makeCurtainPanel(1, 2.1, mats.velvet)];
  for (const curtain of curtains) {
    curtain.mesh.name = `main-curtain-${curtain.side}`;
    curtain.setOpen(look.curtainOpen);
    group.add(curtain.mesh);
  }
  for (const side of [-1, 1]) {
    const panels = SIDE_CURTAINS.filter((layout) => Math.sign(layout.center[0]) === side).map((layout) => {
      const leg = makeCurtainPanel(side, layout.center[2] * 3, mats.velvetDark, 8, 18, false);
      fitBounds(leg.mesh, layout.center, layout.size);
      setStaticVelvetUV(leg.mesh);
      leg.mesh.updateMatrix();
      return leg.mesh.geometry.applyMatrix4(leg.mesh.matrix);
    });
    const geometry = mergeGeometries(panels, true)!;
    panels.forEach((panel) => panel.dispose());
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const legs = new THREE.Mesh(geometry, mats.velvetDark);
    legs.name = side < 0 ? 'side-curtains-left' : 'side-curtains-right';
    legs.receiveShadow = true;
    group.add(legs);
  }

  const valance = new THREE.Group();
  valance.name = 'valance';
  const swags = new THREE.Group();
  swags.name = 'valance-swags';
  const valanceWidth = 7.4 * WU_PER_U;
  const swagSpan = valanceWidth / 5;
  const clothParts: THREE.BufferGeometry[] = [];
  const trimParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const x0 = -valanceWidth / 2 + i * swagSpan;
    const swag = makeSwag(x0, x0 + swagSpan, 0, 0, mats.velvet, mats.goldBright);
    clothParts.push((swag.children[0] as THREE.Mesh).geometry);
    trimParts.push((swag.children[1] as THREE.Mesh).geometry);
  }
  const cloth = new THREE.Mesh(mergeGeometries(clothParts, true)!, mats.velvet);
  cloth.name = 'valance-cloth';
  cloth.receiveShadow = true;
  const trim = new THREE.Mesh(mergeGeometries(trimParts, true)!, mats.goldBright);
  trim.name = 'valance-trim';
  for (const geometry of [...clothParts, ...trimParts]) geometry.dispose();
  for (const mesh of [cloth, trim]) {
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
  }
  swags.add(cloth, trim);
  fitBounds(swags, [0, 5.3 * WU_PER_U, 1.3 * WU_PER_U], [valanceWidth, 0.4 * WU_PER_U, 0.2 * WU_PER_U]);
  setStaticVelvetUV(cloth);
  // Seal at the cloth edge, not the protruding trim bounds, to avoid a light slit.
  const swagTop = swags.position.y;
  const headerHeight = CURTAIN_LAYOUT.top - swagTop;
  const header = new THREE.Mesh(new THREE.BoxGeometry(valanceWidth, headerHeight, 0.08 * WU_PER_U), mats.velvet);
  header.name = 'valance-header';
  header.position.set(0, swagTop + headerHeight / 2, 1.3 * WU_PER_U);
  setStaticVelvetUV(header);
  header.receiveShadow = true;
  valance.add(swags, header);
  group.add(valance);

  const glowTex = canvasTexture(64, 64, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255, 226, 170, 0.9)');
    g.addColorStop(0.4, 'rgba(255, 200, 130, 0.35)');
    g.addColorStop(1, 'rgba(255, 200, 130, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  const haloUniforms = THREE.UniformsUtils.clone(THREE.ShaderLib.sprite.uniforms);
  haloUniforms.diffuse.value.set(STAGE_PALETTE.footlight);
  haloUniforms.opacity.value = 0.5;
  haloUniforms.map.value = glowTex;
  const footShared: FootlightResources = {
    housing: new THREE.CylinderGeometry(0.05, 0.062, 0.06, 12),
    lens: new THREE.SphereGeometry(0.038, 12, 10),
    lensMaterial: new THREE.MeshStandardMaterial({
      color: STAGE_PALETTE.footlight,
      emissive: new THREE.Color(STAGE_PALETTE.footlight),
      emissiveIntensity: 2.2,
      roughness: 0.4,
      toneMapped: false,
    }),
    halo: glowTex ? {
      geometry: new THREE.PlaneGeometry(1, 1),
      material: new THREE.ShaderMaterial({
        uniforms: haloUniforms,
        defines: { USE_MAP: '', MAP_UV: 'uv' },
        vertexShader: `
          #include <common>
          #include <uv_pars_vertex>
          #include <fog_pars_vertex>
          #include <logdepthbuf_pars_vertex>
          #include <clipping_planes_pars_vertex>
          void main() {
            #include <uv_vertex>
            mat4 billboardMatrix = modelViewMatrix * instanceMatrix;
            vec4 mvPosition = billboardMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            vec2 size = vec2(length(billboardMatrix[0].xyz), length(billboardMatrix[1].xyz));
            mvPosition.xy += position.xy * size;
            gl_Position = projectionMatrix * mvPosition;
            #include <logdepthbuf_vertex>
            #include <clipping_planes_vertex>
            #include <fog_vertex>
          }`,
        fragmentShader: THREE.ShaderLib.sprite.fragmentShader,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: true,
      }),
    } : null,
  };
  group.add(makeFootlightBank(-1, mats.gold, footShared), makeFootlightBank(1, mats.gold, footShared));
  const footLightA = new THREE.PointLight(STAGE_PALETTE.footlight, 4, 4.5, 2);
  footLightA.name = 'footlight-fill-left';
  footLightA.position.set(-1.6, 0.18, 2.2);
  const footLightB = new THREE.PointLight(STAGE_PALETTE.footlight, 4, 4.5, 2);
  footLightB.name = 'footlight-fill-right';
  footLightB.position.set(1.6, 0.18, 2.2);
  group.add(footLightA, footLightB);

  const spot = new THREE.SpotLight(STAGE_PALETTE.spot, look.spotIntensity, 0, 0.36, 0.7, 1.5);
  spot.name = 'stage-spot';
  spot.position.set(0, 4.5, 2.9);
  spot.castShadow = true;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.camera.near = 1;
  spot.shadow.camera.far = 12;
  spot.shadow.bias = -0.0008;
  spot.shadow.normalBias = 0.02;
  const spotTarget = new THREE.Object3D();
  spotTarget.name = 'stage-spot-target';
  spotTarget.position.set(0, 0.9, 0);
  spot.target = spotTarget;
  group.add(spot, spotTarget);

  // A perpendicular circular cap would not coincide with the floor.
  const segments = 64;
  const conePos = new Float32Array((segments + 1) * 3);
  const coneIndices: number[] = [];
  for (let i = 0; i < segments; i++) coneIndices.push(0, i + 1, (i + 1) % segments + 1);
  const coneGeo = new THREE.BufferGeometry();
  coneGeo.setAttribute('position', new THREE.BufferAttribute(conePos, 3).setUsage(THREE.DynamicDrawUsage));
  coneGeo.setIndex(coneIndices);
  const godRayMat = new THREE.MeshBasicMaterial({
    color: STAGE_PALETTE.spot, transparent: true, opacity: look.godRay,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    // Additive blending needs no separate front/back sorting passes.
    forceSinglePass: true, toneMapped: false, fog: false,
  });
  const godRay = new THREE.Mesh(coneGeo, godRayMat);
  godRay.name = 'god-ray';
  godRay.renderOrder = 3;
  group.add(godRay);

  const floorBlock = STAGE_BLOCKS.find((block) => block.kind === 'floor')!;
  const footprintMat = new THREE.ShaderMaterial({
    uniforms: {
      color: { value: new THREE.Color(STAGE_PALETTE.spot) },
      opacity: { value: 0.06 },
      floorBounds: { value: new THREE.Vector4(
        floorBlock.center[0] - floorBlock.size[0] / 2,
        floorBlock.center[0] + floorBlock.size[0] / 2,
        STAGE_BOUNDS.backZ, STAGE_BOUNDS.frontZ,
      ) },
    },
    vertexShader: `
      varying vec2 vDisc;
      varying vec2 vFloor;
      void main() {
        vDisc = position.xy;
        vFloor = (modelMatrix * vec4(position, 1.0)).xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 color;
      uniform float opacity;
      uniform vec4 floorBounds;
      varying vec2 vDisc;
      varying vec2 vFloor;
      void main() {
        if (vFloor.x < floorBounds.x || vFloor.x > floorBounds.y || vFloor.y < floorBounds.z || vFloor.y > floorBounds.w) discard;
        float falloff = pow(max(0.0, 1.0 - dot(vDisc, vDisc)), 3.0);
        gl_FragColor = vec4(color, opacity * falloff);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    toneMapped: false,
  });
  const footprint = new THREE.Mesh(new THREE.CircleGeometry(1, segments), footprintMat);
  footprint.name = 'spot-footprint';
  footprint.renderOrder = 2;
  group.add(footprint);

  const dustCount = 240;
  const dustPos = new Float32Array(dustCount * 3);
  const dustSeed = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustSeed[i * 3] = Math.random();
    dustSeed[i * 3 + 1] = Math.random() * Math.PI * 2;
    dustSeed[i * 3 + 2] = 0.3 + Math.random() * 0.7;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3).setUsage(THREE.DynamicDrawUsage));
  const dustMat = new THREE.PointsMaterial({
    color: '#ffe9c8', size: 0.028, transparent: true, opacity: 0.55 * look.dust,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, toneMapped: false,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.name = 'spot-dust';
  dust.renderOrder = 4;
  group.add(dust);

  let intersection: ReturnType<typeof spotFootprint> = null;
  const minorDirection = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const basis = new THREE.Matrix4();
  const tmpVec = new THREE.Vector3();
  const previous = new Float64Array(7).fill(NaN);
  function syncSpotGeometry(): void {
    const p = spot.position;
    const t = spot.target.position;
    if (Object.is(previous[0], p.x) && Object.is(previous[1], p.y) && Object.is(previous[2], p.z)
      && Object.is(previous[3], t.x) && Object.is(previous[4], t.y) && Object.is(previous[5], t.z)
      && Object.is(previous[6], spot.angle)) return;
    previous.set([p.x, p.y, p.z, t.x, t.y, t.z, spot.angle]);
    intersection = previous.every(Number.isFinite) && p.distanceToSquared(t) > 1e-12
      ? spotFootprint(p, t, spot.angle, STAGE_BOUNDS.floorY) : null;
    if (!intersection) return;
    const { center, majorDirection, majorRadius, minorRadius } = intersection;
    if (![center.x, center.z, majorRadius, minorRadius].every(Number.isFinite)) {
      intersection = null;
      return;
    }
    minorDirection.set(majorDirection.z, 0, -majorDirection.x);
    footprint.position.copy(center);
    footprint.scale.set(majorRadius, minorRadius, 1);
    footprint.quaternion.setFromRotationMatrix(basis.makeBasis(majorDirection, minorDirection, up));
    conePos[0] = p.x;
    conePos[1] = p.y;
    conePos[2] = p.z;
    for (let i = 0; i < segments; i++) {
      const angle = i / segments * Math.PI * 2;
      tmpVec.copy(center)
        .addScaledVector(majorDirection, Math.cos(angle) * majorRadius)
        .addScaledVector(minorDirection, Math.sin(angle) * minorRadius);
      conePos[(i + 1) * 3] = tmpVec.x;
      conePos[(i + 1) * 3 + 1] = STAGE_BOUNDS.floorY;
      conePos[(i + 1) * 3 + 2] = tmpVec.z;
    }
    coneGeo.attributes.position.needsUpdate = true;
    coneGeo.computeBoundingBox();
    coneGeo.computeBoundingSphere();
  }

  function updateDust(elapsed: number): void {
    if (!intersection) return;
    const { center, majorDirection, majorRadius, minorRadius } = intersection;
    for (let i = 0; i < dustCount; i++) {
      const rad = dustSeed[i * 3 + 2];
      const cycle = dustSeed[i * 3] + elapsed * 0.018 * (0.5 + rad);
      const t = 0.04 + 0.94 * ((cycle % 1 + 1) % 1);
      const angle = dustSeed[i * 3 + 1] + elapsed * 0.12 * rad;
      // The ellipse-to-apex segment stays inside the cone; t<1 excludes the floor.
      tmpVec.copy(center)
        .addScaledVector(majorDirection, Math.cos(angle) * majorRadius * rad)
        .addScaledVector(minorDirection, Math.sin(angle) * minorRadius * rad)
        .lerp(spot.position, 1 - t);
      dustPos[i * 3] = tmpVec.x;
      dustPos[i * 3 + 1] = tmpVec.y;
      dustPos[i * 3 + 2] = tmpVec.z;
    }
    dustGeo.attributes.position.needsUpdate = true;
    dustGeo.computeBoundingBox();
    dustGeo.computeBoundingSphere();
  }

  function applySpotLook(flicker = 1): void {
    spot.intensity = look.spotIntensity * flicker;
    const power = THREE.MathUtils.clamp(spot.intensity / DEFAULT_LOOK.spotIntensity, 0, 2);
    godRayMat.opacity = look.godRay * power;
    footprintMat.uniforms.opacity.value = 0.06 * power;
    const lit = intersection !== null && power > 0;
    godRay.visible = lit && look.godRay > 0;
    footprint.visible = lit;
    dust.visible = lit && look.dust > 0.01;
  }

  function applyLook(): void {
    applySpotLook();
    dustMat.opacity = 0.55 * look.dust;
    footLightA.intensity = 4 * look.footlight;
    footLightB.intensity = 4 * look.footlight;
    footShared.lensMaterial.emissiveIntensity = 2.2 * look.footlight;
    if (footShared.halo) footShared.halo.material.uniforms.opacity.value = 0.5 * look.footlight;
  }
  syncSpotGeometry();
  updateDust(0);
  applyLook();

  const setCurtain = (open: number) => {
    look.curtainOpen = Number.isFinite(open) ? THREE.MathUtils.clamp(open, 0, 1) : DEFAULT_LOOK.curtainOpen;
    for (const curtain of curtains) curtain.setOpen(look.curtainOpen);
  };
  const setLook = (patch: Partial<StageLook>) => {
    if (patch.curtainOpen !== undefined) setCurtain(patch.curtainOpen);
    if (patch.spotIntensity !== undefined) look.spotIntensity = patch.spotIntensity;
    if (patch.godRay !== undefined) look.godRay = patch.godRay;
    if (patch.dust !== undefined) look.dust = patch.dust;
    if (patch.footlight !== undefined) look.footlight = patch.footlight;
    applyLook();
  };
  let lastElapsed = 0;
  const update = (dt: number, elapsed: number) => {
    syncSpotGeometry();
    if (Number.isFinite(dt) && dt > 0 && Number.isFinite(elapsed)) lastElapsed = elapsed;
    updateDust(lastElapsed);
    const flicker = 1 + Math.sin(lastElapsed * 2.1) * 0.015 + Math.sin(lastElapsed * 5.3) * 0.01;
    applySpotLook(flicker);
  };

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    const resources = new Set<{ dispose(): void }>([spot, footLightA, footLightB]);
    const materials = new Set<THREE.Material>(Object.values(mats));
    group.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) resources.add(object);
      const renderable = object as THREE.Mesh | THREE.Points;
      if (renderable.geometry) resources.add(renderable.geometry);
      if (Array.isArray(renderable.material)) renderable.material.forEach((m) => materials.add(m));
      else if (renderable.material) materials.add(renderable.material);
    });
    for (const material of materials) {
      resources.add(material);
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) resources.add(value);
      }
      if (material instanceof THREE.ShaderMaterial) {
        for (const uniform of Object.values(material.uniforms)) {
          if (uniform.value instanceof THREE.Texture) resources.add(uniform.value);
        }
      }
    }
    for (const resource of resources) resource.dispose();
  };

  return { group, spot, look, bounds: STAGE_BOUNDS, setCurtain, setLook, update, dispose };
}