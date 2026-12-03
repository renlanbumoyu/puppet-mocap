import * as THREE from 'three';

export const WOOD_TILE = { width: 3.2, depth: 1.6, plankWidth: 0.2, resolution: 1024 } as const;

type WoodPixels = {
  readonly map: Readonly<Uint8Array>;
  readonly normalMap: Readonly<Uint8Array>;
  readonly roughnessMap: Readonly<Uint8Array>;
};

type NoiseGrid = { columns: number; rows: number; values: Float64Array };

const TAU = Math.PI * 2;
let cachedPixels: WoodPixels | undefined;

function wrap(value: number): number {
  return value - Math.floor(value);
}

function smooth(value: number): number {
  return value * value * (3 - 2 * value);
}

function hash(value: number): number {
  let bits = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  bits = Math.imul(bits ^ (bits >>> 15), 0x846ca68b);
  return ((bits ^ (bits >>> 16)) >>> 0) / 0xffffffff;
}

function noiseGrid(columns: number, rows: number, seed: number): NoiseGrid {
  const values = new Float64Array(columns * rows);
  for (let i = 0; i < values.length; i++) values[i] = hash(seed + i);
  return { columns, rows, values };
}

function noise(grid: NoiseGrid, u: number, v: number): number {
  const x = wrap(u) * grid.columns;
  const y = wrap(v) * grid.rows;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = (x0 + 1) % grid.columns;
  const y1 = (y0 + 1) % grid.rows;
  const tx = smooth(x - x0);
  const ty = smooth(y - y0);
  const a = grid.values[y0 * grid.columns + x0];
  const b = grid.values[y0 * grid.columns + x1];
  const c = grid.values[y1 * grid.columns + x0];
  const d = grid.values[y1 * grid.columns + x1];
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

function groove(distance: number, width: number): number {
  return 1 - smooth(Math.min(distance / (width * 0.5), 1));
}

function generatePixels(): WoodPixels {
  const size = WOOD_TILE.resolution;
  const period = size - 1;
  const rows = WOOD_TILE.depth / WOOD_TILE.plankWidth;
  const plankLength = WOOD_TILE.width / 2;
  const map = new Uint8Array(size * size * 4);
  const normalMap = new Uint8Array(map.length);
  const roughnessMap = new Uint8Array(map.length);
  const heights = new Float32Array(size * size);
  const fibres = noiseGrid(4, 112, 137);
  const fineFibres = noiseGrid(8, 256, 991);
  const broadGrain = noiseGrid(2, 24, 2357);
  const wearField = noiseGrid(4, 8, 4729);
  const tones = Array.from({ length: rows * 2 }, (_, i) => (hash(8101 + i) - 0.5) * 10);
  const warmth = Array.from({ length: rows * 2 }, (_, i) => (hash(9127 + i) - 0.5) * 2);

  for (let y = 0; y < size; y++) {
    // Canonical periodic coordinates make endpoints identical without patching generated edges.
    const v = wrap(y / period);
    const rowPosition = v * rows;
    const row = Math.floor(rowPosition);
    const across = rowPosition - row;
    const side = groove(Math.min(across, 1 - across) * WOOD_TILE.plankWidth, 0.004);
    for (let x = 0; x < size; x++) {
      const u = wrap(x / period);
      const boardPosition = wrap(u - (row % 2) * 0.25) * 2;
      const board = Math.floor(boardPosition);
      const along = boardPosition - board;
      const end = groove(Math.min(along, 1 - along) * plankLength, 0.006);
      const wood = (1 - side) * (1 - end);
      const boardId = row * 2 + board;
      const warpedV = v + 0.0025 * Math.sin(TAU * u) + 0.0012 * Math.sin(TAU * (2 * u + 3 * v));
      const fibre = (noise(fibres, u, warpedV) - 0.5) * 1.4
        + (noise(fineFibres, u, warpedV) - 0.5) * 0.6;
      const broad = (noise(broadGrain, u, v) - 0.5) * 2;
      const wear = noise(wearField, u, v);
      const shade = tones[boardId] + 4 * fibre + 1.2 * broad + 2 * (wear - 0.5);
      const index = y * size + x;
      const offset = index * 4;
      map[offset] = Math.round(89 + (116 + shade - 89) * wood);
      map[offset + 1] = Math.round(59 + (78 + shade * 0.7 + warmth[boardId] * 0.5 - 59) * wood);
      map[offset + 2] = Math.round(37 + (49 + shade * 0.45 - 37) * wood);
      map[offset + 3] = 255;
      const roughness = 0.75 + tones[boardId] * 0.0015 + fibre * 0.022 + broad * 0.009 - wear * 0.085;
      const roughByte = Math.max(159, Math.min(224, Math.round((0.875 + (roughness - 0.875) * wood) * 255)));
      roughnessMap[offset] = roughnessMap[offset + 1] = roughnessMap[offset + 2] = roughByte;
      roughnessMap[offset + 3] = 255;
      heights[index] = (0.00003 * fibre + 0.000004 * broad) * wood
        - 0.00055 * side - 0.00045 * end * (1 - side);
    }
  }

  const pixelWidth = WOOD_TILE.width / period;
  const pixelDepth = WOOD_TILE.depth / period;
  for (let y = 0; y < size; y++) {
    const wrappedY = y % period;
    const previousY = ((wrappedY + period - 1) % period) * size;
    const nextY = ((wrappedY + 1) % period) * size;
    for (let x = 0; x < size; x++) {
      const wrappedX = x % period;
      const previousX = (wrappedX + period - 1) % period;
      const nextX = (wrappedX + 1) % period;
      const dx = (heights[wrappedY * size + nextX] - heights[wrappedY * size + previousX]) / (2 * pixelWidth);
      const dy = (heights[nextY + wrappedX] - heights[previousY + wrappedX]) / (2 * pixelDepth);
      const length = Math.hypot(dx, dy, 1);
      const offset = (y * size + x) * 4;
      normalMap[offset] = Math.round((-dx / length * 0.5 + 0.5) * 255);
      normalMap[offset + 1] = Math.round((-dy / length * 0.5 + 0.5) * 255);
      normalMap[offset + 2] = Math.round((1 / length * 0.5 + 0.5) * 255);
      normalMap[offset + 3] = 255;
    }
  }
  return { map, normalMap, roughnessMap };
}

function texture(pixels: Readonly<Uint8Array>, colorSpace: THREE.ColorSpace): THREE.DataTexture {
  const result = new THREE.DataTexture(
    pixels.slice(), WOOD_TILE.resolution, WOOD_TILE.resolution, THREE.RGBAFormat, THREE.UnsignedByteType,
  );
  result.colorSpace = colorSpace;
  result.wrapS = result.wrapT = THREE.RepeatWrapping;
  result.minFilter = THREE.LinearMipmapLinearFilter;
  result.magFilter = THREE.LinearFilter;
  result.generateMipmaps = true;
  result.anisotropy = 4;
  result.needsUpdate = true;
  return result;
}

export function createWoodSurface(): { map: THREE.DataTexture; normalMap: THREE.DataTexture; roughnessMap: THREE.DataTexture } {
  const pixels = cachedPixels ??= generatePixels();
  return {
    map: texture(pixels.map, THREE.SRGBColorSpace),
    normalMap: texture(pixels.normalMap, THREE.NoColorSpace),
    roughnessMap: texture(pixels.roughnessMap, THREE.NoColorSpace),
  };
}
