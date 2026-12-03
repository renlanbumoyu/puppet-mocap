import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export type SconceSurface = 'gilded' | 'clay' | 'wireframe';

export interface SconceAsset {
  group: THREE.Group;
  flamePositions: THREE.Vector3[];
  metrics: { triangles: number; vertices: number; drawCalls: number; materials: number };
  setSurface(mode: SconceSurface): void;
  setLit(lit: boolean): void;
  update(elapsed: number): void;
  dispose(): void;
}

type Point = readonly [number, number, number];
const TAU = Math.PI * 2;

function metalTexture(roughness: boolean): THREE.DataTexture {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  let seed = 1937;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const grain = seed / 4294967296;
      const mottle = Math.sin(x * 0.18) * Math.sin(y * 0.11 + Math.cos(x * 0.06));
      const scratch = Math.pow(Math.max(0, Math.sin(x * 1.8 + Math.sin(y * 0.11) * 0.4)), 18);
      const value = roughness
        ? 172 + grain * 43 + mottle * 19 + scratch * 16
        : 111 + grain * 30 + mottle * 9 - scratch * 28;
      const i = (y * size + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
      pixels[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.repeat.set(3, 3);
  texture.needsUpdate = true;
  return texture;
}

function leafGeometry(length: number, width: number, curl: number): THREE.BufferGeometry {
  const rows = 18;
  const columns = 8;
  const stride = columns + 1;
  const layerSize = (rows + 1) * stride;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let side = 0; side < 2; side++) {
    for (let row = 0; row <= rows; row++) {
      const t = row / rows;
      const envelope = Math.pow(Math.sin(Math.PI * t), 0.8);
      const scallop = 0.81 + 0.19 * Math.cos(t * Math.PI * 12);
      const halfWidth = width * Math.max(0.008, envelope) * scallop;
      for (let column = 0; column <= columns; column++) {
        const u = (column / columns) * 2 - 1;
        const ridge = Math.pow(1 - Math.abs(u), 1.7) * length * 0.085 * envelope;
        const veins = Math.sin(t * Math.PI * 12 - Math.abs(u) * 2.7) * width * 0.065 * envelope;
        positions.push(
          halfWidth * u,
          length * t + Math.abs(u) * length * 0.025 * Math.sin(t * Math.PI * 12),
          curl * t * t + ridge + veins - side * 0.004,
        );
        uvs.push(column / columns, t);
      }
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const a = row * stride + column;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
      indices.push(a + layerSize, c + layerSize, b + layerSize, b + layerSize, c + layerSize, d + layerSize);
    }
    for (const column of [0, columns]) {
      const a = row * stride + column;
      const b = a + stride;
      if (column === 0) indices.push(a, b, a + layerSize, b, b + layerSize, a + layerSize);
      else indices.push(a, a + layerSize, b, b, a + layerSize, b + layerSize);
    }
  }
  for (const row of [0, rows]) {
    for (let column = 0; column < columns; column++) {
      const a = row * stride + column;
      const b = a + 1;
      if (row === 0) indices.push(a, a + layerSize, b, b, a + layerSize, b + layerSize);
      else indices.push(a, b, a + layerSize, b, b + layerSize, a + layerSize);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function smoothSeamNormals(geometry: THREE.BufferGeometry, pairs: readonly (readonly [number, number])[]): void {
  const normals = geometry.attributes.normal;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (const [first, last] of pairs) {
    a.fromBufferAttribute(normals, first);
    b.fromBufferAttribute(normals, last);
    a.add(b).normalize();
    normals.setXYZ(first, a.x, a.y, a.z);
    normals.setXYZ(last, a.x, a.y, a.z);
  }
}

function reededTube(curve: THREE.CatmullRomCurve3, radius: number): THREE.BufferGeometry {
  const segments = 84;
  const radial = 16;
  const frames = curve.computeFrenetFrames(segments, false);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const center = curve.getPointAt(t);
    for (let j = 0; j <= radial; j++) {
      const angle = (j / radial) * TAU;
      const r = radius * (0.85 + 0.15 * Math.sin(t * Math.PI)) * (1 + 0.115 * Math.cos(angle * 8 + t * 2));
      const point = center.clone()
        .addScaledVector(frames.normals[i], Math.cos(angle) * r)
        .addScaledVector(frames.binormals[i], Math.sin(angle) * r);
      positions.push(point.x, point.y, point.z);
      uvs.push(j / radial, t);
      if (i < segments && j < radial) {
        const a = i * (radial + 1) + j;
        const b = a + radial + 1;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  smoothSeamNormals(geometry, Array.from({ length: segments + 1 }, (_, i) => [i * (radial + 1), i * (radial + 1) + radial]));
  return geometry;
}

function lathe(profile: readonly (readonly [number, number])[], segments = 48, flutes = 0): THREE.LatheGeometry {
  const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);
  if (flutes) {
    const pos = geometry.attributes.position;
    const minY = Math.min(...profile.map((point) => point[1]));
    const maxY = Math.max(...profile.map((point) => point[1]));
    for (let i = 0; i < pos.count; i++) {
      const angle = Math.atan2(pos.getZ(i), pos.getX(i));
      const t = (pos.getY(i) - minY) / (maxY - minY);
      const factor = 1 + 0.07 * Math.cos(angle * flutes) * Math.sin(t * Math.PI);
      pos.setX(i, pos.getX(i) * factor);
      pos.setZ(i, pos.getZ(i) * factor);
    }
    geometry.computeVertexNormals();
    smoothSeamNormals(geometry, Array.from({ length: profile.length }, (_, i) => [i, segments * profile.length + i]));
  }
  return geometry;
}

function cartouche(): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.17);
  shape.bezierCurveTo(-0.09, 0.25, -0.045, 0.32, -0.15, 0.40);
  shape.bezierCurveTo(-0.28, 0.49, -0.27, 0.60, -0.20, 0.75);
  shape.bezierCurveTo(-0.15, 0.90, -0.20, 1.09, -0.27, 1.25);
  shape.bezierCurveTo(-0.34, 1.40, -0.28, 1.53, -0.13, 1.64);
  shape.bezierCurveTo(-0.06, 1.69, -0.055, 1.78, 0, 1.85);
  shape.bezierCurveTo(0.055, 1.78, 0.06, 1.69, 0.13, 1.64);
  shape.bezierCurveTo(0.28, 1.53, 0.34, 1.40, 0.27, 1.25);
  shape.bezierCurveTo(0.20, 1.09, 0.15, 0.90, 0.20, 0.75);
  shape.bezierCurveTo(0.27, 0.60, 0.28, 0.49, 0.15, 0.40);
  shape.bezierCurveTo(0.045, 0.32, 0.09, 0.25, 0, 0.17);
  shape.closePath();
  return shape;
}

export function createGildedSconce(): SconceAsset {
  const group = new THREE.Group();
  group.name = 'Theatre sconce / Ormolu No. 01';
  const bumpMap = metalTexture(false);
  const roughnessMap = metalTexture(true);
  const gold = new THREE.MeshStandardMaterial({
    name: 'Satin ormolu', color: '#bea16a', metalness: 0.94, roughness: 0.36,
    bumpMap, bumpScale: 0.0008, roughnessMap, envMapIntensity: 1.05,
  });
  const polished = new THREE.MeshStandardMaterial({
    name: 'Burnished edges', color: '#e5c78b', metalness: 0.98, roughness: 0.21,
    bumpMap, bumpScale: 0.0003, envMapIntensity: 1.15,
  });
  const antique = new THREE.MeshStandardMaterial({
    name: 'Recessed bronze', color: '#605035', metalness: 0.86, roughness: 0.49,
    roughnessMap, bumpMap, bumpScale: 0.0012,
  });
  const wax = new THREE.MeshStandardMaterial({
    name: 'Ivory beeswax', color: '#e5d2aa', roughness: 0.64, metalness: 0,
    bumpMap, bumpScale: 0.0005,
  });
  const wick = new THREE.MeshStandardMaterial({ name: 'Charred cotton', color: '#24160e', roughness: 0.95 });
  const crystal = new THREE.MeshPhysicalMaterial({
    name: 'Champagne cut crystal', color: '#f2e3c5', metalness: 0,
    roughness: 0.07, transmission: 0.72, thickness: 0.025, ior: 1.52,
    clearcoat: 1, envMapIntensity: 1.3, flatShading: true,
  });
  const outerFire = new THREE.MeshBasicMaterial({
    name: 'Amber flame', color: '#ff9e37', transparent: true, opacity: 0.82,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
  const innerFire = new THREE.MeshBasicMaterial({
    name: 'Flame heart', color: '#fff3cf', toneMapped: false,
  });
  const clay = new THREE.MeshStandardMaterial({ name: 'Clay inspection', color: '#b7b5ad', metalness: 0, roughness: 0.8 });
  const wire = new THREE.MeshBasicMaterial({ name: 'Topology inspection', color: '#d5c4a0', wireframe: true });
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const matrix = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const translation = new THREE.Vector3();
  const scaling = new THREE.Vector3();

  function add(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    position: Point = [0, 0, 0],
    euler: Point = [0, 0, 0],
    scale: Point = [1, 1, 1],
    order: THREE.EulerOrder = 'XYZ',
  ): void {
    rotation.setFromEuler(new THREE.Euler(...euler, order));
    matrix.compose(translation.set(...position), rotation, scaling.set(...scale));
    geometry.applyMatrix4(matrix);
    const list = batches.get(material) ?? [];
    list.push(geometry);
    batches.set(material, list);
  }

  function pipe(points: Point[], radius: number, material: THREE.Material, segments = 48): void {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    add(new THREE.TubeGeometry(curve, segments, radius, 8, false), material);
  }

  function bead(position: Point, radius: number, material = polished): void {
    add(new THREE.SphereGeometry(radius, 8, 6), material, position);
  }

  function ring(position: Point, radius: number, thickness: number, material = polished): void {
    add(new THREE.TorusGeometry(radius, thickness, 6, 48), material, position, [Math.PI / 2, 0, 0]);
  }

  function leaf(position: Point, length: number, width: number, curl: number, angles: Point = [0, 0, 0], order: THREE.EulerOrder = 'XYZ'): void {
    add(leafGeometry(length, width, curl), gold, position, angles, [1, 1, 1], order);
    const points = Array.from({ length: 13 }, (_, i) => {
      const t = i / 12;
      return new THREE.Vector3(0, length * t, curl * t * t + length * 0.085 * Math.sin(Math.PI * t) + 0.002);
    });
    const vein = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 18, 0.0018, 5, false);
    add(vein, polished, position, angles, [1, 1, 1], order);
  }

  const outline = cartouche();
  add(new THREE.ExtrudeGeometry(outline, {
    depth: 0.044, bevelEnabled: true, bevelSegments: 3, steps: 1,
    bevelSize: 0.012, bevelThickness: 0.012, curveSegments: 14,
  }), antique, [0, 0, 0.02]);
  const inset = new THREE.ExtrudeGeometry(outline, {
    depth: 0.016, bevelEnabled: true, bevelSegments: 2, steps: 1,
    bevelSize: 0.007, bevelThickness: 0.007, curveSegments: 14,
  });
  inset.translate(0, -1.01, 0);
  add(inset, gold, [0, 1.01, 0.072], [0, 0, 0], [0.84, 0.91, 1]);
  const contour = outline.getSpacedPoints(220).slice(0, -1);
  for (const [sx, sy, z, radius] of [[0.985, 0.992, 0.068, 0.009], [0.78, 0.87, 0.095, 0.005]] as const) {
    const curve = new THREE.CatmullRomCurve3(contour.map((p) => new THREE.Vector3(p.x * sx, (p.y - 1.01) * sy + 1.01, z)), true);
    add(new THREE.TubeGeometry(curve, 220, radius, 6, true), polished);
  }
  const beadingCurve = new THREE.CatmullRomCurve3(contour.map((p) => new THREE.Vector3(p.x * 0.905, (p.y - 1.01) * 0.95 + 1.01, 0.09)), true);
  for (let i = 0; i < 92; i++) {
    const p = beadingCurve.getPointAt(i / 92);
    bead([p.x, p.y, p.z], 0.0068);
  }

  add(new THREE.SphereGeometry(1, 24, 16), antique, [0, 1.17, 0.097], [0, 0, 0], [0.124, 0.225, 0.024]);
  const oval = new THREE.EllipseCurve(0, 1.17, 0.121, 0.224, 0, TAU);
  const ovalCurve = new THREE.CatmullRomCurve3(oval.getPoints(80).slice(0, -1).map((p) => new THREE.Vector3(p.x, p.y, 0.116)), true);
  add(new THREE.TubeGeometry(ovalCurve, 80, 0.006, 6, true), polished);
  for (let i = -3; i <= 3; i++) {
    const x = i * 0.025;
    const h = Math.sqrt(1 - (x / 0.11) ** 2) * 0.18;
    pipe([[x, 1.17 - h, 0.113], [x, 1.17, 0.134], [x, 1.17 + h, 0.113]], 0.0035, gold, 24);
  }

  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      leaf([side * (0.045 + i * 0.017), 0.33 + i * 0.14, 0.105], 0.25 - i * 0.018, 0.053, 0.045, [0, side * 0.13, -side * (0.62 + i * 0.13)]);
    }
    leaf([side * 0.205, 1.29, 0.104], 0.23, 0.053, 0.053, [0, -side * 0.1, side * 0.45]);
    leaf([side * 0.14, 1.44, 0.12], 0.24, 0.055, 0.052, [0.03, 0, -side * 0.62]);
    const scroll: Point[] = [];
    for (let i = 0; i <= 56; i++) {
      const t = i / 56;
      const angle = -Math.PI * 0.25 + t * TAU * 1.13;
      const radius = 0.107 * (1 - t) + 0.011;
      scroll.push([side * (0.20 + Math.cos(angle) * radius), 1.50 + Math.sin(angle) * radius, 0.116 + t * 0.018]);
    }
    pipe(scroll, 0.012, polished, 70);
    const end = scroll[scroll.length - 1];
    bead(end, 0.014);
  }
  for (let i = -4; i <= 4; i++) {
    leaf([i * 0.006, 1.60, 0.116 + Math.abs(i) * 0.002], 0.285 - Math.abs(i) * 0.011, 0.043, 0.045, [0, 0, i * 0.245]);
  }
  leaf([0, 0.235, 0.114], 0.31, 0.072, 0.055);
  add(lathe([[0, 0], [0.013, 0.013], [0.025, 0.045], [0.028, 0.085], [0.017, 0.13], [0.038, 0.166], [0.039, 0.181], [0.018, 0.198]], 32, 8), gold, [0, 0.015, 0.084]);
  ring([0, 0.195, 0.084], 0.037, 0.004);
  for (const y of [0.43, 1.47]) {
    add(new THREE.SphereGeometry(0.017, 16, 8), polished, [0, y, 0.133], [0, 0, 0], [1, 1, 0.35]);
    add(new THREE.BoxGeometry(0.019, 0.0023, 0.001), antique, [0, y, 0.139], [0, 0, 0.5]);
  }

  add(lathe([[0.018, 0], [0.047, 0.018], [0.051, 0.045], [0.037, 0.075], [0.038, 0.1]], 40, 10), gold, [0, 0.565, 0.148], [Math.PI / 2, 0, 0]);
  for (const side of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.605, 0.175),
      new THREE.Vector3(side * 0.19, 0.54, 0.28),
      new THREE.Vector3(side * 0.40, 0.565, 0.45),
      new THREE.Vector3(side * 0.575, 0.72, 0.535),
      new THREE.Vector3(side * 0.61, 0.94, 0.54),
      new THREE.Vector3(side * 0.59, 1.14, 0.52),
    ]);
    add(reededTube(curve, 0.035), gold);
    const frames = curve.computeFrenetFrames(84, false);
    for (const angle of [Math.PI * 0.3, Math.PI * 0.9, Math.PI * 1.6]) {
      const points = Array.from({ length: 85 }, (_, i) => {
        const t = i / 84;
        const radius = 0.035 * (0.86 + 0.15 * Math.sin(t * Math.PI));
        return curve.getPointAt(t)
          .addScaledVector(frames.normals[i], Math.cos(angle + t * 0.25) * radius)
          .addScaledVector(frames.binormals[i], Math.sin(angle + t * 0.25) * radius);
      });
      add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 64, 0.0026, 5, false), polished);
    }
    pipe([
      [side * 0.37, 0.58, 0.46], [side * 0.45, 0.72, 0.50],
      [side * 0.39, 0.86, 0.51], [side * 0.25, 0.86, 0.49],
      [side * 0.21, 0.77, 0.47], [side * 0.27, 0.72, 0.47],
      [side * 0.31, 0.77, 0.48],
    ], 0.017, gold, 70);
    bead([side * 0.31, 0.77, 0.48], 0.021);
    leaf([side * 0.16, 0.54, 0.304], 0.24, 0.065, 0.045, [-0.14, side * 0.16, -side * 1.18]);
    leaf([side * 0.545, 0.735, 0.553], 0.255, 0.054, 0.03, [-0.13, 0, -side * 0.33]);
    leaf([side * 0.59, 1.027, 0.52], 0.135, 0.035, 0.029, [0.25, 0, side * 0.20]);
  }
  const centralArm = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.605, 0.175), new THREE.Vector3(0, 0.50, 0.40),
    new THREE.Vector3(0, 0.62, 0.68), new THREE.Vector3(0, 0.91, 0.80),
    new THREE.Vector3(0, 1.19, 0.75), new THREE.Vector3(0, 1.43, 0.72),
  ]);
  add(reededTube(centralArm, 0.041), gold);
  leaf([0, 0.54, 0.51], 0.36, 0.072, 0.14, [0.37, 0, 0]);
  leaf([0, 0.81, 0.824], 0.29, 0.060, -0.035, [-0.05, 0, 0]);
  for (const side of [-1, 1]) {
    leaf([side * 0.025, 0.70, 0.80], 0.18, 0.043, 0.025, [0, 0, -side * 0.57]);
  }
  ring([0, 1.225, 0.745], 0.037, 0.006);

  const flamePositions: THREE.Vector3[] = [];
  const flames: THREE.Group[] = [];
  const candleLocations: Point[] = [[-0.59, 1.14, 0.52], [0.59, 1.14, 0.52], [0, 1.43, 0.72]];
  const pendantProfile = [[0, -0.132], [0.009, -0.112], [0.025, -0.077], [0.022, -0.048], [0.008, -0.014], [0, 0]] as const;
  candleLocations.forEach(([x, y, z], candleIndex) => {
    add(lathe([
      [0.030, -0.028], [0.045, -0.016], [0.045, 0], [0.061, 0.016],
      [0.085, 0.041], [0.117, 0.064], [0.133, 0.074], [0.133, 0.085],
      [0.111, 0.091], [0.081, 0.083], [0.054, 0.087], [0.054, 0.123],
      [0.043, 0.13], [0.034, 0.13],
    ], 64, 16), gold, [x, y, z]);
    ring([x, y - 0.01, z], 0.045, 0.0045, antique);
    ring([x, y + 0.085, z], 0.131, 0.0053);
    ring([x, y + 0.12, z], 0.052, 0.004);
    ring([x, y + 0.128, z], 0.047, 0.0035, antique);
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * TAU;
      leaf([x + Math.sin(angle) * 0.031, y + 0.009, z + Math.cos(angle) * 0.031], 0.091, 0.022, 0.018, [0.84, angle, 0], 'YXZ');
    }
    for (let i = 0; i < 6; i++) {
      const angle = ((i + 0.5) / 6) * TAU;
      const px = x + Math.cos(angle) * 0.125;
      const pz = z + Math.sin(angle) * 0.125;
      add(new THREE.TorusGeometry(0.0075, 0.0018, 5, 12), polished, [px, y + 0.064, pz], [0, -angle, 0]);
      add(new THREE.TorusGeometry(0.0075, 0.0018, 5, 12), polished, [px, y + 0.052, pz], [0, -angle + Math.PI / 2, 0]);
      bead([px, y + 0.034, pz], 0.0085, gold);
      const pendant = lathe(pendantProfile, 8).toNonIndexed();
      pendant.computeVertexNormals();
      add(pendant, crystal, [px, y + 0.026, pz], [0, angle, 0]);
    }
    const candleBase = y + 0.125;
    const candleHeight = candleIndex === 2 ? 0.30 : 0.26;
    add(lathe([
      [0, 0], [0.031, 0], [0.037, 0.012], [0.037, candleHeight * 0.3],
      [0.034, candleHeight * 0.95], [0.033, candleHeight],
      [0.025, candleHeight + 0.001], [0.017, candleHeight - 0.014], [0, candleHeight - 0.014],
    ], 40), wax, [x, candleBase, z]);
    for (let i = 0; i < 7; i++) {
      const angle = (i / 7) * TAU + candleIndex * 0.75;
      const length = 0.023 + (0.5 + 0.5 * Math.sin(i * 11.3 + candleIndex * 1.7)) * 0.079;
      const px = x + Math.cos(angle) * 0.034;
      const pz = z + Math.sin(angle) * 0.034;
      pipe([
        [px, candleBase + candleHeight - 0.004, pz],
        [px + Math.cos(angle) * 0.002, candleBase + candleHeight - length * 0.5, pz + Math.sin(angle) * 0.002],
        [px, candleBase + candleHeight - length, pz],
      ], 0.0038, wax, 12);
      bead([px, candleBase + candleHeight - length, pz], 0.0046, wax);
    }
    const candleTop = candleBase + candleHeight;
    pipe([[x, candleTop - 0.013, z], [x + 0.002, candleTop + 0.012, z], [x - 0.003, candleTop + 0.024, z]], 0.0021, wick, 10);
    const flame = new THREE.Group();
    flame.name = `Candle flame ${candleIndex + 1}`;
    flame.position.set(x, candleTop + 0.013, z);
    const outer = new THREE.Mesh(lathe([[0, 0], [0.010, 0.012], [0.018, 0.035], [0.014, 0.057], [0.007, 0.082], [0, 0.117]], 16), outerFire);
    const core = new THREE.Mesh(lathe([[0, 0], [0.006, 0.009], [0.010, 0.026], [0.007, 0.043], [0, 0.074]], 12), innerFire);
    core.position.z = 0.002;
    flame.add(outer, core);
    flames.push(flame);
    flamePositions.push(new THREE.Vector3(x, candleTop + 0.055, z));
  });

  const surfaces = new Map<THREE.Mesh, THREE.Material>();
  for (const [material, geometries] of batches) {
    const normalized = geometries.map((geometry) => {
      if (geometry.index) {
        const expanded = geometry.toNonIndexed();
        geometry.dispose();
        return expanded;
      }
      return geometry;
    });
    const merged = mergeGeometries(normalized, false)!;
    const combined = mergeVertices(merged);
    merged.dispose();
    normalized.forEach((geometry) => geometry.dispose());
    combined.computeBoundingBox();
    combined.computeBoundingSphere();
    const mesh = new THREE.Mesh(combined, material);
    mesh.name = material.name;
    mesh.castShadow = material !== crystal;
    mesh.receiveShadow = material !== crystal;
    group.add(mesh);
    surfaces.set(mesh, material);
  }
  group.add(...flames);
  group.updateMatrixWorld(true);
  const metrics = { triangles: 0, vertices: 0, drawCalls: 0, materials: 0 };
  const materialSet = new Set<THREE.Material>();
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    metrics.vertices += object.geometry.attributes.position.count;
    metrics.triangles += (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3;
    metrics.drawCalls += 1;
    materialSet.add(object.material as THREE.Material);
  });
  metrics.materials = materialSet.size;
  let surface: SconceSurface = 'gilded';
  let lit = true;
  function updateFlameVisibility(): void {
    flames.forEach((flame) => { flame.visible = lit && surface === 'gilded'; });
  }

  return {
    group, flamePositions, metrics,
    setSurface(mode) {
      surface = mode;
      surfaces.forEach((original, mesh) => {
        mesh.material = mode === 'gilded' ? original : mode === 'clay' ? clay : wire;
      });
      updateFlameVisibility();
    },
    setLit(value) {
      lit = value;
      updateFlameVisibility();
    },
    update(elapsed) {
      flames.forEach((flame, i) => {
        const t = elapsed + i * 2.17;
        flame.rotation.z = Math.sin(t * 3.1) * 0.042 + Math.sin(t * 8.3) * 0.018;
        flame.rotation.x = Math.sin(t * 2.7 + 1) * 0.02;
        flame.scale.y = 1 + Math.sin(t * 7.1) * 0.027 + Math.sin(t * 13.3) * 0.013;
      });
    },
    dispose() {
      group.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      [gold, polished, antique, wax, wick, crystal, outerFire, innerFire, clay, wire].forEach((material) => material.dispose());
      bumpMap.dispose();
      roughnessMap.dispose();
      group.clear();
    },
  };
}
