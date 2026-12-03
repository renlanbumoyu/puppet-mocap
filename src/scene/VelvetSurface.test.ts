import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createVelvetSurface, VELVET_TILE } from './VelvetSurface';

type Surface = ReturnType<typeof createVelvetSurface>;
const keys = ['normalMap', 'roughnessMap'] as const;
const size = VELVET_TILE.resolution;
const period = size - 1;
const allocated = new Set<THREE.DataTexture>();

function track(surface: Surface): Surface {
  for (const key of keys) allocated.add(surface[key]);
  return surface;
}

function dispose(surface: Surface): void {
  for (const key of keys) {
    surface[key].dispose();
    allocated.delete(surface[key]);
  }
}

function data(texture: THREE.DataTexture): Uint8Array {
  return texture.image.data as Uint8Array;
}

function equalPixels(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function at(pixels: Uint8Array, x: number, y: number, channel = 0): number {
  return pixels[(y * size + x) * 4 + channel];
}

// Evaluate outside the image grid to verify derivatives across periodic boundaries independently.
function referenceNoise(u: number, v: number, columns: number, rows: number, seed: number): number {
  const x = (u - Math.floor(u)) * columns;
  const y = (v - Math.floor(v)) * rows;
  const tx = x - Math.floor(x);
  const ty = y - Math.floor(y);
  const sx = 6 * tx ** 5 - 15 * tx ** 4 + 10 * tx ** 3;
  const sy = 6 * ty ** 5 - 15 * ty ** 4 + 10 * ty ** 3;
  let sum = 0;
  for (let dy = 0; dy <= 1; dy++) {
    for (let dx = 0; dx <= 1; dx++) {
      const column = (Math.floor(x) + dx) % columns;
      const row = (Math.floor(y) + dy) % rows;
      const value = seed + row * columns + column;
      let bits = Math.imul(value ^ (value >>> 16), 0x7feb352d);
      bits = Math.imul(bits ^ (bits >>> 15), 0x846ca68b);
      const signed = ((bits ^ (bits >>> 16)) >>> 0) / 0xffffffff * 2 - 1;
      sum += signed * (dx === 0 ? 1 - sx : sx) * (dy === 0 ? 1 - sy : sy);
    }
  }
  return sum;
}

function referenceField(u: number, v: number): { height: number; roughness: number } {
  // Sines remain analytic outside [0, 1], including either side of the seam.
  const tau = Math.PI * 2;
  const warp = Math.sin(tau * 48 * u + 0.18 * Math.sin(tau * (2 * u + 3 * v))
    + 0.08 * Math.sin(tau * (5 * u - 2 * v)) + 0.35);
  const weft = Math.sin(tau * 64 * v + 0.16 * Math.sin(tau * (3 * u - 2 * v) + 0.7) + 1.1);
  const nap = referenceNoise(u, v, 64, 80, 173);
  const fineNap = referenceNoise(u, v, 112, 96, 2909);
  return {
    height: 1e-5 * (0.6 * warp + 0.4 * weft + 0.8 * nap + 0.4 * fineNap),
    roughness: 0.93 + 0.026 * nap + 0.008 * fineNap + 0.002 * warp + 0.002 * weft,
  };
}

describe('VelvetSurface', () => {
  let surface: Surface;

  beforeAll(() => {
    expect(typeof document).toBe('undefined');
    expect(typeof window).toBe('undefined');
    surface = track(createVelvetSurface());
  });

  afterAll(() => {
    for (const texture of allocated) texture.dispose();
    allocated.clear();
  });

  it('creates only two opaque linear RGBA8 maps with the fixed tile and sampler configuration', () => {
    expect(VELVET_TILE).toEqual({ width: 0.24, height: 0.24, resolution: 512 });
    expect(Object.keys(surface).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      const texture = surface[key];
      expect(texture).toBeInstanceOf(THREE.DataTexture);
      expect(texture.image.width).toBe(512);
      expect(texture.image.height).toBe(512);
      expect(data(texture)).toBeInstanceOf(Uint8Array);
      expect(data(texture).byteLength).toBe(512 * 512 * 4);
      expect(texture.format).toBe(THREE.RGBAFormat);
      expect(texture.type).toBe(THREE.UnsignedByteType);
      expect(texture.colorSpace).toBe(THREE.NoColorSpace);
      expect(texture.wrapS).toBe(THREE.RepeatWrapping);
      expect(texture.wrapT).toBe(THREE.RepeatWrapping);
      expect(texture.minFilter).toBe(THREE.LinearMipmapLinearFilter);
      expect(texture.magFilter).toBe(THREE.LinearFilter);
      expect(texture.generateMipmaps).toBe(true);
      expect(texture.anisotropy).toBe(4);
      expect(texture.repeat.toArray()).toEqual([1, 1]);
      expect(texture.offset.toArray()).toEqual([0, 0]);
      expect(texture.flipY).toBe(false);
      expect(texture.version).toBeGreaterThan(0);
      expect(texture.source.version).toBeGreaterThan(0);
    }
    let mipBytes = 0;
    for (let level = size; level >= 1; level /= 2) mipBytes += level * level * 4 * keys.length;
    expect(mipBytes).toBe(2_796_200);
  });

  it('reuses warm CPU pixels but returns independent textures, sources, images and buffers', () => {
    const sine = vi.spyOn(Math, 'sin');
    let other: Surface;
    try {
      other = track(createVelvetSurface());
      expect(sine).not.toHaveBeenCalled();
    } finally {
      sine.mockRestore();
    }
    for (const key of keys) {
      expect(other[key] === surface[key]).toBe(false);
      expect(other[key].source === surface[key].source).toBe(false);
      expect(other[key].image === surface[key].image).toBe(false);
      expect(data(other[key]) === data(surface[key])).toBe(false);
      expect(data(other[key]).buffer === data(surface[key]).buffer).toBe(false);
      expect(equalPixels(data(other[key]), data(surface[key]))).toBe(true);
    }
    expect(new Set([...keys.map((key) => data(surface[key]).buffer), ...keys.map((key) => data(other[key]).buffer)]).size)
      .toBe(4);
    dispose(other);
  });

  it('isolates pixel/sampler mutations and disposal from existing instances and the private cache', () => {
    const other = track(createVelvetSurface());
    let disposals = 0;
    let originalDisposals = 0;
    const onOriginalDispose = (): void => { originalDisposals++; };
    for (const key of keys) {
      data(other[key]).fill(0);
      other[key].repeat.set(7, 9);
      other[key].colorSpace = THREE.SRGBColorSpace;
      other[key].addEventListener('dispose', () => { disposals++; });
      surface[key].addEventListener('dispose', onOriginalDispose);
    }
    dispose(other);
    for (const key of keys) surface[key].removeEventListener('dispose', onOriginalDispose);
    expect(disposals).toBe(2);
    expect(originalDisposals).toBe(0);
    const next = track(createVelvetSurface());
    for (const key of keys) {
      expect(equalPixels(data(next[key]), data(surface[key]))).toBe(true);
      expect(data(surface[key])[3]).toBe(255);
      expect(surface[key].repeat.toArray()).toEqual([1, 1]);
      expect(next[key].repeat.toArray()).toEqual([1, 1]);
      expect(surface[key].colorSpace).toBe(THREE.NoColorSpace);
      expect(next[key].colorSpace).toBe(THREE.NoColorSpace);
    }
    dispose(next);
  });

  it('regenerates identical cold pixels regardless of Math.random state', async () => {
    vi.resetModules();
    // THREE itself may use randomness for UUIDs, but generated pixel data must not.
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.8125);
    try {
      const fresh = await import('./VelvetSurface');
      const other = track(fresh.createVelvetSurface());
      for (const key of keys) {
        expect(equalPixels(data(other[key]), data(surface[key]))).toBe(true);
        expect(data(other[key]).buffer === data(surface[key]).buffer).toBe(false);
      }
      dispose(other);
    } finally {
      random.mockRestore();
    }
  });

  it('matches every RGBA channel along both pairs of opposite boundaries exactly', () => {
    for (const key of keys) {
      const pixels = data(surface[key]);
      let mismatches = 0;
      for (let i = 0; i < size; i++) {
        for (let channel = 0; channel < 4; channel++) {
          if (at(pixels, 0, i, channel) !== at(pixels, period, i, channel)) mismatches++;
          if (at(pixels, i, 0, channel) !== at(pixels, i, period, channel)) mismatches++;
        }
      }
      expect(mismatches, key).toBe(0);
    }
  });

  it('keeps every decoded normal finite, outward, nearly unit and mildly but visibly varied', () => {
    const pixels = data(surface.normalMap);
    let invalid = 0;
    let maxLengthError = 0;
    let minZ = 1;
    let maxTilt = 0;
    let tiltSquared = 0;
    const min = [1, 1];
    const max = [-1, -1];
    const sum = [0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      const x = pixels[i] / 255 * 2 - 1;
      const y = pixels[i + 1] / 255 * 2 - 1;
      const z = pixels[i + 2] / 255 * 2 - 1;
      const length = Math.hypot(x, y, z);
      if (!Number.isFinite(length) || pixels[i + 3] !== 255) invalid++;
      maxLengthError = Math.max(maxLengthError, Math.abs(length - 1));
      minZ = Math.min(minZ, z);
      maxTilt = Math.max(maxTilt, Math.hypot(x, y));
      tiltSquared += x * x + y * y;
      min[0] = Math.min(min[0], x);
      min[1] = Math.min(min[1], y);
      max[0] = Math.max(max[0], x);
      max[1] = Math.max(max[1], y);
      sum[0] += x;
      sum[1] += y;
    }
    expect(invalid).toBe(0);
    expect(maxLengthError).toBeLessThanOrEqual(0.02);
    expect(minZ).toBeGreaterThan(0.98);
    expect(maxTilt).toBeLessThan(0.06);
    const rmsTilt = Math.sqrt(tiltSquared / (size * size));
    expect(rmsTilt).toBeGreaterThan(0.005);
    expect(rmsTilt).toBeLessThan(0.025);
    for (let axis = 0; axis < 2; axis++) {
      expect(min[axis]).toBeLessThan(-0.01);
      expect(max[axis]).toBeGreaterThan(0.01);
      expect(Math.abs(sum[axis] / (size * size))).toBeLessThan(0.001);
    }
  });

  it('keeps all roughness channels opaque, neutral and within 0.88..0.98 with modest nonflat nap', () => {
    const pixels = data(surface.roughnessMap);
    let min = 255;
    let max = 0;
    let invalid = 0;
    let sum = 0;
    let squaredSum = 0;
    const levels = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4) {
      const value = pixels[i];
      min = Math.min(min, value);
      max = Math.max(max, value);
      sum += value;
      squaredSum += value * value;
      levels.add(value);
      if (value !== pixels[i + 1] || value !== pixels[i + 2] || pixels[i + 3] !== 255) invalid++;
    }
    const mean = sum / (size * size);
    const deviation = Math.sqrt(squaredSum / (size * size) - mean * mean) / 255;
    expect(invalid).toBe(0);
    expect(min / 255).toBeGreaterThanOrEqual(0.88);
    expect(max / 255).toBeLessThanOrEqual(0.98);
    expect((max - min) / 255).toBeGreaterThan(0.025);
    expect((max - min) / 255).toBeLessThan(0.085);
    expect(levels.size).toBeGreaterThan(8);
    expect(mean / 255).toBeGreaterThan(0.92);
    expect(mean / 255).toBeLessThan(0.94);
    expect(deviation).toBeGreaterThan(0.007);
    expect(deviation).toBeLessThan(0.022);
  });

  it('uses normalized negative world-space height derivatives with a size-1 period, including seam neighbours', () => {
    const normals = data(surface.normalMap);
    const roughness = data(surface.roughnessMap);
    const step = 1 / period;
    const samples: [number, number][] = [];
    for (let y = 7; y < period; y += 23) {
      for (let x = 11; x < period; x += 29) samples.push([x, y]);
    }
    for (let i = 0; i < size; i++) {
      for (const edge of [0, 1, period - 1, period]) samples.push([edge, i], [i, edge]);
    }
    let maxComponentError = 0;
    let directionMismatches = 0;
    let roughnessMismatches = 0;
    let maxHeight = 0;
    for (const [x, y] of samples) {
      const u = x / period;
      const v = y / period;
      const dx = (referenceField(u + step, v).height - referenceField(u - step, v).height)
        / (2 * VELVET_TILE.width * step);
      const dy = (referenceField(u, v + step).height - referenceField(u, v - step).height)
        / (2 * VELVET_TILE.height * step);
      const length = Math.hypot(dx, dy, 1);
      const expected = [-dx / length, -dy / length, 1 / length];
      for (let channel = 0; channel < 3; channel++) {
        const actual = at(normals, x, y, channel) / 255 * 2 - 1;
        maxComponentError = Math.max(maxComponentError, Math.abs(actual - expected[channel]));
        if (Math.abs(expected[channel]) > 1 / 255 && actual * expected[channel] <= 0) directionMismatches++;
      }
      const field = referenceField(u, v);
      maxHeight = Math.max(maxHeight, Math.abs(field.height));
      if (at(roughness, x, y) !== Math.round(field.roughness * 255)) roughnessMismatches++;
    }
    expect(maxComponentError).toBeLessThanOrEqual(1 / 255 + 1e-10);
    expect(directionMismatches).toBe(0);
    expect(roughnessMismatches).toBe(0);
    expect(maxHeight).toBeGreaterThan(8e-6);
    expect(maxHeight).toBeLessThanOrEqual(2.2e-5);
  });
});
