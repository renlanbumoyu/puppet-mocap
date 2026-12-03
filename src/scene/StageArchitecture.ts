import * as THREE from 'three';
import type { StageBlock } from './StageLayout';

type Triple = readonly [number, number, number];

const palette = {
  umber: new THREE.Color('#29170f'),
  chestnut: new THREE.Color('#57301d'),
  bronze: new THREE.Color('#94602e'),
  gold: new THREE.Color('#d9a354'),
  highlight: new THREE.Color('#f5d496'),
  black: new THREE.Color('#170f12'),
  oxblood: new THREE.Color('#400f1b'),
  burgundy: new THREE.Color('#751c30'),
  crystal: new THREE.Color('#d5e3e8'),
  crystalShade: new THREE.Color('#9dabbc'),
  candle: new THREE.Color('#f4deb2'),
};

class Batch {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];
  private colors: number[] = [];

  add(
    primitive: THREE.BufferGeometry,
    color: THREE.Color,
    position: Triple = [0, 0, 0],
    scale: Triple = [1, 1, 1],
    rotation: Triple = [0, 0, 0],
  ): void {
    const geometry = primitive.index ? primitive.toNonIndexed() : primitive;
    geometry.applyMatrix4(new THREE.Matrix4().compose(
      new THREE.Vector3(...position),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
      new THREE.Vector3(...scale),
    ));
    const p = geometry.getAttribute('position');
    const n = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      this.positions.push(p.getX(i), p.getY(i), p.getZ(i));
      this.normals.push(n.getX(i), n.getY(i), n.getZ(i));
      this.uvs.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
      this.colors.push(color.r, color.g, color.b);
    }
    geometry.dispose();
    if (geometry !== primitive) primitive.dispose();
  }

  box(size: Triple, position: Triple, color: THREE.Color): void {
    this.add(new THREE.BoxGeometry(...size), color, position);
  }

  bead(position: Triple, radius: number, color = palette.highlight, scale: Triple = [1, 1, 1]): void {
    this.add(new THREE.SphereGeometry(radius, 6, 4), color, position, scale);
  }

  tube(points: Triple[], radius: number, color = palette.gold, segments = 12, radial = 5): void {
    this.add(new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))),
      segments, radius, radial, false,
    ), color);
  }

  turned(profile: readonly (readonly [number, number])[], position: Triple, color: THREE.Color, segments = 16): void {
    this.add(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments), color, position);
  }

  finish(size: Triple, yaw = 0): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    if (yaw !== 0) geometry.rotateY(yaw);
    geometry.computeBoundingBox();
    const center = geometry.boundingBox!.getCenter(new THREE.Vector3());
    const extent = geometry.boundingBox!.getSize(new THREE.Vector3());
    geometry.translate(-center.x, -center.y, -center.z);
    geometry.scale(size[0] / extent.x, size[1] / extent.y, size[2] / extent.z);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function leaf(batch: Batch, position: Triple, width: number, height: number, angle = 0, color = palette.gold, yaw = 0): void {
  const geometry = new THREE.SphereGeometry(1, 6, 4);
  const p = geometry.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    p.setXYZ(i, p.getX(i) * (0.78 + 0.22 * y), y, p.getZ(i) + 0.55 * y * y);
  }
  geometry.computeVertexNormals();
  batch.add(geometry, color, position, [width / 2, height / 2, width * 0.22], [0, yaw, angle]);
}

function rosette(batch: Batch, position: Triple, radius: number, petals = 6): void {
  for (let i = 0; i < petals; i++) {
    const angle = i * Math.PI * 2 / petals;
    leaf(batch, [position[0] - Math.sin(angle) * radius * 0.55, position[1] + Math.cos(angle) * radius * 0.55, position[2]],
      radius * 0.62, radius * 1.12, angle, i % 2 ? palette.gold : palette.highlight);
  }
  batch.bead([position[0], position[1], position[2] + radius * 0.18], radius * 0.32, palette.bronze, [1, 1, 0.55]);
}

function oval(batch: Batch, position: Triple, width: number, height: number, tube = 0.045): void {
  batch.add(new THREE.TorusGeometry(1, tube, 6, 24), palette.gold, position, [width / 2, height / 2, Math.min(width, height) / 2]);
  batch.add(new THREE.SphereGeometry(1, 10, 6), palette.oxblood, [position[0], position[1], position[2] - 0.025], [width * 0.43, height * 0.43, 0.035]);
}

function pillar(batch: Batch): void {
  batch.box([0.87, 9.8, 0.43], [0, 0, -0.1], palette.chestnut);
  batch.box([0.56, 8.65, 0.13], [0, 0, 0.1], palette.umber);
  for (const side of [-1, 1]) {
    batch.box([0.095, 9.05, 0.2], [side * 0.43, 0, 0.12], palette.bronze);
    batch.box([0.047, 8.92, 0.14], [side * 0.43, 0, 0.245], palette.highlight);
    batch.box([0.04, 8.65, 0.075], [side * 0.3, 0, 0.205], palette.gold);
    for (let i = 0; i < 19; i++) batch.bead([side * 0.355, -4.14 + i * 0.46, 0.215], 0.032);
  }
  for (const end of [-1, 1]) {
    batch.box([1, 0.17, 0.64], [0, end * 4.915, 0], palette.gold);
    batch.box([0.95, 0.1, 0.59], [0, end * 4.755, 0.01], palette.highlight);
    batch.box([0.8, 0.31, 0.5], [0, end * 4.55, -0.02], palette.bronze);
    batch.box([0.94, 0.065, 0.6], [0, end * 4.36, 0.03], palette.gold);
    for (let i = -2; i <= 2; i++) leaf(batch, [i * 0.15, end * 4.55, 0.27], 0.16, 0.29, end === 1 ? 0 : Math.PI, palette.highlight);
  }
  for (let i = 0; i < 8; i++) {
    const y = -3.68 + i * 1.05;
    if (i % 2 === 0) rosette(batch, [0, y, 0.22], 0.2);
    else {
      batch.add(new THREE.OctahedronGeometry(1), palette.highlight, [0, y, 0.22], [0.12, 0.21, 0.065]);
      for (const side of [-1, 1]) leaf(batch, [side * 0.12, y - 0.21, 0.19], 0.16, 0.38, -side * 0.55);
    }
  }
}

function lintel(batch: Batch): void {
  batch.box([14, 1.12, 0.4], [0, 0, -0.1], palette.umber);
  batch.box([13.76, 0.54, 0.15], [0, -0.04, 0.13], palette.chestnut);
  const tiers: readonly Triple[] = [[14, 0.13, 0.6], [13.9, 0.075, 0.55], [13.74, 0.075, 0.52], [13.98, 0.1, 0.57]];
  const heights = [0.535, 0.36, -0.35, -0.55];
  tiers.forEach((size, i) => batch.box(size, [0, heights[i], 0], i % 2 ? palette.highlight : palette.gold));
  for (let i = 0; i < 57; i++) batch.bead([-6.72 + i * 0.24, 0.24, 0.245], 0.045);
  for (let i = -6; i <= 6; i++) {
    if (Math.abs(i) < 2) continue;
    leaf(batch, [i, -0.07, 0.23], 0.19, 0.36, 0, palette.gold);
    batch.add(new THREE.OctahedronGeometry(1), palette.bronze, [i + 0.42, -0.09, 0.22], [0.055, 0.1, 0.04]);
  }
  oval(batch, [0, -0.025, 0.31], 0.95, 0.79, 0.09);
  rosette(batch, [0, -0.03, 0.355], 0.22);
  for (const side of [-1, 1]) {
    batch.tube([[side * 0.46, -0.2, 0.3], [side * 0.9, -0.29, 0.26], [side * 1.34, -0.08, 0.25], [side * 1.2, 0.13, 0.26], [side * 1.02, 0.06, 0.29], [side * 1.14, -0.015, 0.3]], 0.035, palette.gold, 20);
    leaf(batch, [side * 0.65, 0.02, 0.29], 0.18, 0.46, -side * 0.85, palette.highlight);
  }
}

function column(batch: Batch): void {
  const shaft = new THREE.CylinderGeometry(1, 1, 7.2, 48, 8, false);
  const p = shaft.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const t = (p.getY(i) + 3.6) / 7.2;
    const angle = Math.atan2(p.getZ(i), p.getX(i));
    const radius = 0.28 * (1 - 0.18 * t + 0.045 * Math.sin(t * Math.PI)) * (1 + 0.11 * Math.cos(angle * 12));
    p.setXYZ(i, p.getX(i) * radius, p.getY(i), p.getZ(i) * radius);
  }
  shaft.computeVertexNormals();
  batch.add(shaft, palette.bronze);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    batch.tube([0, 0.5, 1].map((t): Triple => {
      const r = 0.28 * (1 - 0.18 * t + 0.045 * Math.sin(t * Math.PI)) * 1.11;
      return [Math.cos(a) * r, -3.54 + t * 7.08, Math.sin(a) * r];
    }), 0.011, palette.gold, 6, 4);
  }
  batch.box([0.81, 0.17, 0.81], [0, -4.38, 0], palette.chestnut);
  batch.box([0.81, 0.065, 0.81], [0, -4.27, 0], palette.gold);
  batch.turned([[0, -4.235], [0.38, -4.235], [0.38, -4.13], [0.32, -4.04], [0.36, -3.97], [0.36, -3.87], [0.28, -3.81], [0.29, -3.63], [0.32, -3.58], [0, -3.58]], [0, 0, 0], palette.gold, 24);
  batch.turned([[0, 3.55], [0.27, 3.55], [0.3, 3.63], [0.28, 3.76], [0.33, 3.97], [0.39, 4.12], [0.39, 4.22], [0, 4.22]], [0, 0, 0], palette.bronze, 24);
  for (let i = 0; i < 10; i++) {
    const angle = i * Math.PI / 5;
    leaf(batch, [Math.sin(angle) * 0.29, 3.9, Math.cos(angle) * 0.29], 0.23, 0.57, 0, i % 2 ? palette.highlight : palette.gold, angle);
  }
  batch.box([0.78, 0.09, 0.78], [0, 4.255, 0], palette.highlight);
  batch.box([0.81, 0.12, 0.81], [0, 4.36, 0], palette.gold);
}

function wall(batch: Batch): void {
  batch.box([9.74, 9.1, 0.12], [0, 0, -0.105], palette.oxblood);
  for (const y of [-4.47, -3.75, 3.68, 4.46]) {
    batch.box([9.74, y < -4 || y > 4 ? 0.14 : 0.055, 0.19], [0, y, 0], palette.gold);
    batch.box([9.74, 0.026, 0.22], [0, y + 0.1, 0.01], palette.highlight);
  }
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * 3.18;
    batch.box([2.84, 7.08, 0.07], [x, 0, -0.01], palette.black);
    batch.box([2.61, 6.83, 0.045], [x, 0, 0.025], palette.burgundy);
    batch.box([2.37, 6.57, 0.025], [x, 0, 0.055], palette.oxblood);
    for (const side of [-1, 1]) {
      batch.box([0.065, 7.22, 0.13], [x + side * 1.44, 0, 0.015], palette.gold);
      batch.box([0.024, 6.65, 0.05], [x + side * 1.2, 0, 0.085], palette.bronze);
      batch.box([2.94, 0.065, 0.13], [x, side * 3.58, 0.015], palette.gold);
      batch.box([2.43, 0.024, 0.05], [x, side * 3.32, 0.085], palette.bronze);
    }
    rosette(batch, [x, 2.75, 0.08], 0.29);
    for (const side of [-1, 1]) leaf(batch, [x + side * 0.2, 2.38, 0.08], 0.22, 0.56, -side * 0.5);
    batch.add(new THREE.OctahedronGeometry(1), palette.gold, [x, -2.75, 0.08], [0.16, 0.27, 0.028]);
  }
}

function balconyPoint(t: number, y: number, inset = 0): Triple {
  const angle = t * Math.PI / 2;
  return [Math.sin(angle) * (1.55 - inset), y, Math.cos(angle) * (1.43 - inset) - 0.36];
}

function balconyBand(batch: Batch, top: number, height: number, thickness: number, color: THREE.Color, inset = 0): void {
  const shape = new THREE.Shape();
  for (let i = 0; i <= 20; i++) {
    const [x, , z] = balconyPoint(-1 + i / 10, 0, inset);
    if (i === 0) shape.moveTo(x, z);
    else shape.lineTo(x, z);
  }
  for (let i = 20; i >= 0; i--) {
    const [x, , z] = balconyPoint(-1 + i / 10, 0, inset + thickness);
    shape.lineTo(x, z);
  }
  shape.closePath();
  batch.add(new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, steps: 1 }), color, [0, top, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
}

function balcony(batch: Batch, side: number): void {
  const deck = new THREE.Shape();
  for (let i = 0; i <= 16; i++) {
    const [x, , z] = balconyPoint(-1 + i / 8, 0);
    if (i === 0) deck.moveTo(x, z);
    else deck.lineTo(x, z);
  }
  deck.lineTo(1.55, -1.1);
  deck.lineTo(-1.55, -1.1);
  deck.closePath();
  batch.add(new THREE.ExtrudeGeometry(deck, { depth: 0.16, bevelEnabled: false, steps: 1 }), palette.umber,
    [0, -0.72, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
  batch.box([2.85, 1.4, 0.17], [0, -0.04, -1.015], palette.black);
  batch.box([2.51, 0.67, 0.16], [0, -0.02, -0.88], palette.burgundy);
  batch.box([0.17, 1.78, 0.57], [side * 1.45, -0.02, -0.78], palette.chestnut);
  batch.box([0.045, 1.78, 0.08], [side * 1.45, -0.02, -0.46], palette.gold);
  for (let i = -3; i <= 3; i++) batch.box([0.024, 0.6, 0.024], [i * 0.35, -0.02, -0.78], palette.bronze);
  balconyBand(batch, -0.06, 0.73, 0.15, palette.chestnut, 0.035);
  balconyBand(batch, -0.17, 0.43, 0.035, palette.burgundy, 0.022);
  balconyBand(batch, -0.69, 0.11, 0.2, palette.gold);
  balconyBand(batch, -0.06, 0.075, 0.19, palette.highlight);
  const rail = Array.from({ length: 17 }, (_, i) => balconyPoint(-1 + i / 8, 0.69, 0.04));
  batch.tube(rail, 0.065, palette.gold, 24, 6);
  for (let i = 0; i < 9; i++) {
    const t = -0.94 + i * 0.235;
    const [x, , z] = balconyPoint(t, 0, 0.045);
    batch.turned([[0.048, -0.06], [0.031, 0.06], [0.027, 0.19], [0.05, 0.32], [0.029, 0.43], [0.024, 0.64], [0.047, 0.69]], [x, 0, z], palette.gold, 6);
  }
  oval(batch, [0, -0.39, 1.105], 0.54, 0.43, 0.1);
  rosette(batch, [0, -0.39, 1.15], 0.145, 5);
  for (const direction of [-1, 1]) leaf(batch, [direction * 0.32, -0.4, 1.05], 0.14, 0.42, -direction * 1.08, palette.gold);
}

function crystal(batch: Batch, position: Triple, size = 1, alternate = false): void {
  const primitive = new THREE.LatheGeometry([
    new THREE.Vector2(0, -0.19), new THREE.Vector2(0.061, -0.025),
    new THREE.Vector2(0.048, 0.065), new THREE.Vector2(0, 0.13),
  ], 6);
  const faceted = primitive.toNonIndexed();
  primitive.dispose();
  faceted.computeVertexNormals();
  batch.add(faceted, alternate ? palette.crystalShade : palette.crystal, position, [size, size, size]);
}

function chandelier(batch: Batch): void {
  batch.turned([[0, -0.93], [0.065, -0.85], [0.035, -0.68], [0.09, -0.57], [0.065, -0.46], [0.055, 0.18], [0.085, 0.31], [0.045, 0.43], [0.045, 1.1], [0, 1.13]], [0, 0, 0], palette.gold, 12);
  crystal(batch, [0, -1.09, 0], 1.4);
  for (let i = 0; i < 5; i++) {
    batch.add(new THREE.TorusGeometry(0.054, 0.012, 4, 10), palette.highlight, [0, 1.16 + i * 0.083, 0], [0.72, 1, 1], [0, i % 2 * Math.PI / 2, 0]);
  }
  batch.add(new THREE.TorusGeometry(0.34, 0.028, 6, 24), palette.gold, [0, 0.79, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    const radial = (r: number, y: number): Triple => [Math.cos(a) * r, y, Math.sin(a) * r];
    batch.tube([radial(0.04, 1.08), radial(0.22, 1.01), radial(0.34, 0.8), radial(0.25, 0.67)], 0.018, palette.highlight, 10, 4);
  }
  for (let tier = 0; tier < 2; tier++) {
    const count = tier === 0 ? 8 : 6;
    const radius = tier === 0 ? 0.7 : 0.43;
    const reach = tier === 0 ? 1.03 : 0.67;
    const y = tier === 0 ? -0.44 : 0.25;
    batch.add(new THREE.TorusGeometry(radius, 0.033, 6, count * 5), palette.gold, [0, y, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
    for (let i = 0; i < count; i++) {
      const a = i * Math.PI * 2 / count + tier * Math.PI / 6;
      const radial = (r: number, h: number): Triple => [Math.cos(a) * r, h, Math.sin(a) * r];
      batch.tube([radial(0.055, y + 0.2), radial(radius * 0.49, y - 0.17), radial(radius, y - 0.07), radial(reach, y + 0.12), radial(reach, y + 0.27)], 0.024, palette.gold, 16, 5);
      const bowl = radial(reach, y + 0.27);
      batch.turned([[0, -0.06], [0.047, -0.06], [0.105, -0.012], [0.105, 0.012], [0.056, 0.038], [0, 0.038]], bowl, palette.highlight, 10);
      batch.add(new THREE.CylinderGeometry(0.028, 0.035, 0.2, 8), palette.candle, radial(reach, y + 0.405));
      batch.bead(radial(reach, y + 0.55), 0.036, palette.candle, [0.72, 1.6, 0.72]);
      batch.tube([radial(radius, y - 0.035), radial(radius, y - 0.12)], 0.008, palette.highlight, 1, 4);
      crystal(batch, radial(radius, y - 0.235), tier === 0 ? 1 : 0.8, i % 3 === 1);
      const garland: Triple[] = [];
      for (let j = 0; j <= 8; j++) {
        const fraction = j / 8;
        const angle = a + fraction * Math.PI * 2 / count;
        const drop = Math.sin(fraction * Math.PI) * 0.2;
        garland.push([Math.cos(angle) * radius, y - 0.055 - drop, Math.sin(angle) * radius]);
      }
      batch.tube(garland, 0.008, palette.bronze, 8, 4);
      for (const j of [2, 4, 6]) {
        const [x, h, z] = garland[j];
        batch.add(new THREE.OctahedronGeometry(0.038), j === 4 ? palette.crystal : palette.crystalShade, [x, h, z], [1, 1.25, 1]);
      }
      if (tier === 0) {
        const [x, h, z] = garland[4];
        crystal(batch, [x, h - 0.12, z], 0.68);
      }
    }
  }
}

export function createStageArchitecture(block: StageBlock, material: THREE.Material): THREE.Mesh {
  const batch = new Batch();
  const side = block.center[0] < 0 ? -1 : 1;
  switch (block.kind) {
    case 'frame':
      if (block.size[0] > block.size[1]) lintel(batch);
      else pillar(batch);
      break;
    case 'column': column(batch); break;
    case 'wall': wall(batch); break;
    case 'balcony': balcony(batch, side); break;
    case 'chandelier': chandelier(batch); break;
    default: throw new Error(`Unsupported architecture kind: ${block.kind}`);
  }
  const geometry = batch.finish(block.size, block.kind === 'wall' ? -side * Math.PI / 2 : 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = block.name;
  mesh.position.set(...block.center);
  mesh.castShadow = block.kind === 'frame' || block.kind === 'wall';
  mesh.receiveShadow = true;
  return mesh;
}
