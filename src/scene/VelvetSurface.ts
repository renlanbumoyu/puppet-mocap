import * as THREE from 'three';

export const VELVET_TILE = { width: 0.24, height: 0.24, resolution: 512 } as const;

type VelvetPixels = {
  readonly normalMap: Readonly<Uint8Array>;
  readonly roughnessMap: Readonly<Uint8Array>;
};

type NoiseGrid = { columns: number; rows: number; values: Float64Array };

const TAU = Math.PI * 2;
let cachedPixels: VelvetPixels | undefined;

function wrap(value: number): number {
  return value - Math.floor(value);
}

function smooth(value: number): number {
  return value * value * value * (value * (value * 6 - 15) + 10);
}

function hash(value: number): number {
  let bits = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  bits = Math.imul(bits ^ (bits >>> 15), 0x846ca68b);
  return ((bits ^ (bits >>> 16)) >>> 0) / 0xffffffff;
}

function noiseGrid(columns: number, rows: number, seed: number): NoiseGrid {
  const values = new Float64Array(columns * rows);
  for (let i = 0; i < values.length; i++) values[i] = hash(seed + i) * 2 - 1;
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

function generatePixels(): VelvetPixels {
  const size = VELVET_TILE.resolution;
  const period = size - 1;
  const normalMap = new Uint8Array(size * size * 4);
  const roughnessMap = new Uint8Array(normalMap.length);
  const heights = new Float64Array(size * size);
  const napGrid = noiseGrid(64, 80, 173);
  const fineNapGrid = noiseGrid(112, 96, 2909);

  for (let y = 0; y < size; y++) {
    // Canonical periodic coordinates, not a post-generation edge-copy seam fix.
    const v = wrap(y / period);
    for (let x = 0; x < size; x++) {
      const u = wrap(x / period);
      // Integer cycle counts keep the phase-warped fibres periodic.
      const warp = Math.sin(TAU * 48 * u + 0.18 * Math.sin(TAU * (2 * u + 3 * v))
        + 0.08 * Math.sin(TAU * (5 * u - 2 * v)) + 0.35);
      const weft = Math.sin(TAU * 64 * v + 0.16 * Math.sin(TAU * (3 * u - 2 * v) + 0.7) + 1.1);
      const nap = noise(napGrid, u, v);
      const fineNap = noise(fineNapGrid, u, v);
      const index = y * size + x;
      heights[index] = 1e-5 * (0.6 * warp + 0.4 * weft + 0.8 * nap + 0.4 * fineNap);
      const roughness = 0.93 + 0.026 * nap + 0.008 * fineNap + 0.002 * warp + 0.002 * weft;
      const roughByte = Math.round(roughness * 255);
      const offset = index * 4;
      roughnessMap[offset] = roughnessMap[offset + 1] = roughnessMap[offset + 2] = roughByte;
      roughnessMap[offset + 3] = 255;
    }
  }

  const pixelWidth = VELVET_TILE.width / period;
  const pixelHeight = VELVET_TILE.height / period;
  for (let y = 0; y < size; y++) {
    // The duplicate endpoint is not an extra sample in the derivative's period.
    const wrappedY = y % period;
    const previousY = ((wrappedY + period - 1) % period) * size;
    const nextY = ((wrappedY + 1) % period) * size;
    for (let x = 0; x < size; x++) {
      const wrappedX = x % period;
      const previousX = (wrappedX + period - 1) % period;
      const nextX = (wrappedX + 1) % period;
      const dx = (heights[wrappedY * size + nextX] - heights[wrappedY * size + previousX]) / (2 * pixelWidth);
      const dy = (heights[nextY + wrappedX] - heights[previousY + wrappedX]) / (2 * pixelHeight);
      const length = Math.hypot(dx, dy, 1);
      const offset = (y * size + x) * 4;
      normalMap[offset] = Math.round((-dx / length * 0.5 + 0.5) * 255);
      normalMap[offset + 1] = Math.round((-dy / length * 0.5 + 0.5) * 255);
      normalMap[offset + 2] = Math.round((1 / length * 0.5 + 0.5) * 255);
      normalMap[offset + 3] = 255;
    }
  }
  return { normalMap, roughnessMap };
}

function texture(pixels: Readonly<Uint8Array>): THREE.DataTexture {
  const result = new THREE.DataTexture(
    pixels.slice(), VELVET_TILE.resolution, VELVET_TILE.resolution, THREE.RGBAFormat, THREE.UnsignedByteType,
  );
  result.colorSpace = THREE.NoColorSpace;
  result.wrapS = result.wrapT = THREE.RepeatWrapping;
  result.minFilter = THREE.LinearMipmapLinearFilter;
  result.magFilter = THREE.LinearFilter;
  result.generateMipmaps = true;
  result.anisotropy = 4;
  result.repeat.set(1, 1);
  result.needsUpdate = true;
  return result;
}

export function createVelvetSurface(): { normalMap: THREE.DataTexture; roughnessMap: THREE.DataTexture } {
  const pixels = cachedPixels ??= generatePixels();
  return {
    normalMap: texture(pixels.normalMap),
    roughnessMap: texture(pixels.roughnessMap),
  };
}
