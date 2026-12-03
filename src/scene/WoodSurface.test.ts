import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWoodSurface, WOOD_TILE } from './WoodSurface';

type Surface = ReturnType<typeof createWoodSurface>;
const keys = ['map', 'normalMap', 'roughnessMap'] as const;
const size = WOOD_TILE.resolution;
const period = size - 1;
const pixelWidth = WOOD_TILE.width / period;
const pixelDepth = WOOD_TILE.depth / period;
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

function wrap(value: number): number {
  return value - Math.floor(value);
}

function at(pixels: Uint8Array, x: number, y: number, channel = 0): number {
  return pixels[(y * size + x) * 4 + channel];
}

function sample(texture: THREE.DataTexture, u: number, v: number, channel = 0): number {
  return at(data(texture), Math.round(wrap(u) * period), Math.round(wrap(v) * period), channel);
}

function sampledCoverage(coordinate: number, worldLength: number, width: number): number {
  const distance = Math.abs(Math.round(wrap(coordinate) * period) / period - wrap(coordinate)) * worldLength;
  const t = Math.min(distance / (width * 0.5), 1);
  return 1 - t * t * (3 - 2 * t);
}

function localBody(texture: THREE.DataTexture, u: number, v: number, axis: 'u' | 'v'): number {
  const du = axis === 'u' ? 3 / period : 0;
  const dv = axis === 'v' ? 3 / period : 0;
  return (sample(texture, u - du, v - dv) + sample(texture, u + du, v + dv)) / 2;
}

function seamDistances(u: number, v: number): { side: number; end: number } {
  const rowPosition = v * 8;
  const across = wrap(rowPosition);
  const along = wrap((u - (Math.floor(rowPosition) % 2) * 0.25) * 2);
  return {
    side: Math.min(across, 1 - across) * WOOD_TILE.plankWidth,
    end: Math.min(along, 1 - along) * (WOOD_TILE.width / 2),
  };
}

describe('WoodSurface', () => {
  let surface: Surface;

  beforeAll(() => {
    expect(typeof document).toBe('undefined');
    expect(typeof window).toBe('undefined');
    surface = track(createWoodSurface());
  });

  afterAll(() => {
    for (const texture of allocated) texture.dispose();
    allocated.clear();
  });

  it('在无 DOM 环境创建冻结规格的三张 RGBA8 纹理', () => {
    expect(WOOD_TILE).toEqual({ width: 3.2, depth: 1.6, plankWidth: 0.2, resolution: 1024 });
    expect(Object.keys(surface).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      const texture = surface[key];
      expect(texture).toBeInstanceOf(THREE.DataTexture);
      expect(texture.image.width).toBe(1024);
      expect(texture.image.height).toBe(1024);
      expect(data(texture)).toBeInstanceOf(Uint8Array);
      expect(data(texture).byteLength).toBe(4 * 1024 * 1024);
      expect(texture.format).toBe(THREE.RGBAFormat);
      expect(texture.type).toBe(THREE.UnsignedByteType);
      expect(texture.colorSpace).toBe(key === 'map' ? THREE.SRGBColorSpace : THREE.NoColorSpace);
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
    for (let levelSize = size; levelSize >= 1; levelSize /= 2) mipBytes += levelSize * levelSize * 4 * 3;
    expect(mipBytes).toBe(16 * 1024 * 1024 - 4);
  });

  it('惰性像素缓存不重复执行昂贵生成，纹理、source、image 和缓冲独立', () => {
    const sine = vi.spyOn(Math, 'sin');
    let other: Surface;
    try {
      other = track(createWoodSurface());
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
      expect(data(other[key]).every((value, index) => value === data(surface[key])[index])).toBe(true);
    }
    expect(new Set(keys.map((key) => data(other[key]).buffer)).size).toBe(3);
    for (const key of keys) {
      data(other[key]).fill(0);
      other[key].repeat.set(7, 9);
      expect(data(surface[key])[3]).toBe(255);
      expect(surface[key].repeat.toArray()).toEqual([1, 1]);
    }
    let disposals = 0;
    let sourceDisposals = 0;
    const onSourceDispose = (): void => { sourceDisposals++; };
    for (const key of keys) {
      other[key].addEventListener('dispose', () => { disposals++; });
      surface[key].addEventListener('dispose', onSourceDispose);
    }
    dispose(other);
    for (const key of keys) surface[key].removeEventListener('dispose', onSourceDispose);
    expect(disposals).toBe(3);
    expect(sourceDisposals).toBe(0);
    const next = track(createWoodSurface());
    for (const key of keys) {
      expect(data(next[key]).every((value, index) => value === data(surface[key])[index])).toBe(true);
      expect(next[key].repeat.toArray()).toEqual([1, 1]);
    }
    dispose(next);
  });

  it('冷缓存重新生成也逐字节确定，不依赖 Math.random 的状态', async () => {
    vi.resetModules();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.8125);
    try {
      const fresh = await import('./WoodSurface');
      const other = track(fresh.createWoodSurface());
      for (const key of keys) {
        expect(data(other[key]).every((value, index) => value === data(surface[key])[index])).toBe(true);
      }
      dispose(other);
    } finally {
      random.mockRestore();
    }
  });

  it('三图最后一行/列与第一行/列的全部 RGBA 字节严格相同', () => {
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

  it('解码法线均有限、朝外且量化后长度误差不超过 0.02', () => {
    const pixels = data(surface.normalMap);
    let maxLengthError = 0;
    let minZ = 1;
    let invalid = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const x = pixels[i] / 255 * 2 - 1;
      const y = pixels[i + 1] / 255 * 2 - 1;
      const z = pixels[i + 2] / 255 * 2 - 1;
      const length = Math.hypot(x, y, z);
      if (!Number.isFinite(length) || pixels[i + 3] !== 255) invalid++;
      maxLengthError = Math.max(maxLengthError, Math.abs(length - 1));
      minZ = Math.min(minZ, z);
    }
    expect(invalid).toBe(0);
    expect(maxLengthError).toBeLessThanOrEqual(0.02);
    expect(minZ).toBeGreaterThan(0);
    expect(minZ).toBeLessThan(0.999);
  });

  it('粗糙度保持 0.62–0.88，表面有柔和变化而非只有接缝变化', () => {
    const pixels = data(surface.roughnessMap);
    let min = 255;
    let max = 0;
    let invalid = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      min = Math.min(min, pixels[i]);
      max = Math.max(max, pixels[i]);
      if (pixels[i] !== pixels[i + 1] || pixels[i] !== pixels[i + 2] || pixels[i + 3] !== 255) invalid++;
    }
    expect(invalid).toBe(0);
    expect(min / 255).toBeGreaterThanOrEqual(0.62);
    expect(max / 255).toBeLessThanOrEqual(0.88);
    expect((max - min) / 255).toBeGreaterThan(0.09);
    const body = [];
    for (let x = 32; x < period; x += 32) body.push(sample(surface.roughnessMap, x / period, 0.0625) / 255);
    expect(Math.max(...body) - Math.min(...body)).toBeGreaterThan(0.025);
    expect(Math.max(...body)).toBeLessThan(0.82);
  });

  it('暖棕颜色不透明、没有黑白极值，板间差异清晰但克制', () => {
    const pixels = data(surface.map);
    const min = [255, 255, 255];
    const max = [0, 0, 0];
    const sum = [0, 0, 0];
    let invalid = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      for (let channel = 0; channel < 3; channel++) {
        min[channel] = Math.min(min[channel], pixels[i + channel]);
        max[channel] = Math.max(max[channel], pixels[i + channel]);
        sum[channel] += pixels[i + channel];
      }
      if (pixels[i + 3] !== 255 || pixels[i] <= pixels[i + 1] || pixels[i + 1] <= pixels[i + 2]) invalid++;
    }
    expect(invalid).toBe(0);
    const ranges = [[100, 130], [65, 90], [40, 60]];
    for (let channel = 0; channel < 3; channel++) {
      expect(min[channel]).toBeGreaterThan(25);
      expect(max[channel]).toBeLessThan(145);
      expect(max[channel] - min[channel]).toBeGreaterThan(8);
      expect(sum[channel] / (size * size)).toBeGreaterThanOrEqual(ranges[channel][0]);
      expect(sum[channel] / (size * size)).toBeLessThanOrEqual(ranges[channel][1]);
    }
    const boardMeans: number[] = [];
    for (let row = 0; row < 8; row++) {
      for (let board = 0; board < 2; board++) {
        let total = 0;
        for (let y = 1; y <= 8; y++) {
          for (let x = 1; x <= 8; x++) {
            const u = (row % 2) * 0.25 + (board + x / 9) * 0.5;
            const v = (row + y / 9) / 8;
            total += sample(surface.map, u, v);
          }
        }
        boardMeans.push(total / 64);
      }
    }
    expect(Math.max(...boardMeans) - Math.min(...boardMeans)).toBeGreaterThan(3);
    expect(Math.max(...boardMeans) - Math.min(...boardMeans)).toBeLessThan(14);
  });

  it('八行木板各含两段 1.6wu 长板，相邻行端缝错开且接缝更暗更粗糙', () => {
    for (let row = 0; row < 8; row++) {
      const v = (row + 0.5) / 8;
      for (let end = 0; end < 2; end++) {
        const u = (row % 2) * 0.25 + end * 0.5;
        const coverage = sampledCoverage(u, WOOD_TILE.width, 0.006);
        const prominence = sample(surface.roughnessMap, u, v) - localBody(surface.roughnessMap, u, v, 'u');
        expect(prominence).toBeGreaterThan(0.07 * 255 * coverage);
        expect(localBody(surface.map, u, v, 'u') - sample(surface.map, u, v)).toBeGreaterThan(10 * coverage);
        const adjacentV = wrap(v + 1 / 8);
        const adjacentProminence = sample(surface.roughnessMap, u, adjacentV)
          - localBody(surface.roughnessMap, u, adjacentV, 'u');
        expect(prominence - adjacentProminence).toBeGreaterThan(0.06 * 255 * coverage);
      }
      const sideV = row / 8;
      const coverage = sampledCoverage(sideV, WOOD_TILE.depth, 0.004);
      expect(sample(surface.roughnessMap, 0.125, sideV) - localBody(surface.roughnessMap, 0.125, sideV, 'v'))
        .toBeGreaterThan(0.07 * 255 * coverage);
      expect(localBody(surface.map, 0.125, sideV, 'v') - sample(surface.map, 0.125, sideV))
        .toBeGreaterThan(10 * coverage);
    }
  });

  it('边缝约 0.004wu、端缝约 0.006wu，不扩展成密集宽槽', () => {
    for (const [axis, width, step] of [['u', 0.006, pixelWidth], ['v', 0.004, pixelDepth]] as const) {
      const outside = Math.ceil(width / (2 * step)) + 1;
      const before = axis === 'u'
        ? sample(surface.roughnessMap, -outside / period, 0.0625)
        : sample(surface.roughnessMap, 0.125, -outside / period);
      const after = axis === 'u'
        ? sample(surface.roughnessMap, outside / period, 0.0625)
        : sample(surface.roughnessMap, 0.125, outside / period);
      let groovePixels = 0;
      for (let offset = -8; offset <= 8; offset++) {
        const value = axis === 'u'
          ? sample(surface.roughnessMap, offset / period, 0.0625)
          : sample(surface.roughnessMap, 0.125, offset / period);
        const baseline = offset < 0 ? before : offset > 0 ? after : (before + after) / 2;
        if (value - baseline > 3) groovePixels++;
      }
      expect(Math.abs(groovePixels * step - width)).toBeLessThanOrEqual(step);
    }
  });

  it('周期边界与内部接缝两侧法线均指向沟槽，U/V 分量方向正确', () => {
    const normals = data(surface.normalMap);
    const decode = (x: number, y: number, channel: number): number => at(normals, x, y, channel) / 255 * 2 - 1;
    const rowCenter = Math.round(period / 16);
    const boardCenter = Math.round(period / 8);
    expect(decode(period - 1, rowCenter, 0)).toBeGreaterThan(0.02);
    expect(decode(1, rowCenter, 0)).toBeLessThan(-0.02);
    expect(decode(boardCenter, period - 1, 1)).toBeGreaterThan(0.02);
    expect(decode(boardCenter, 1, 1)).toBeLessThan(-0.02);
    const end = Math.round(period / 2);
    expect(decode(end - 1, rowCenter, 0)).toBeGreaterThan(0.02);
    expect(decode(end + 1, rowCenter, 0)).toBeLessThan(-0.02);
    const side = Math.round(period / 8);
    expect(decode(boardCenter, side - 1, 1)).toBeGreaterThan(0.02);
    expect(decode(boardCenter, side + 1, 1)).toBeLessThan(-0.02);
  });

  it('避开接缝后纤维沿 U 延伸，V 向变化明显大于 U 向且对比柔和', () => {
    const pixels = data(surface.map);
    let changeU = 0;
    let changeV = 0;
    let samples = 0;
    for (let y = 4; y < period - 4; y += 4) {
      for (let x = 4; x < period - 4; x += 4) {
        const distance = seamDistances(x / period, y / period);
        if (distance.side < 0.015 || distance.end < 0.025) continue;
        const value = at(pixels, x, y);
        changeU += Math.abs(value - at(pixels, x + 1, y));
        changeV += Math.abs(value - at(pixels, x, y + 1));
        samples++;
      }
    }
    expect(samples).toBeGreaterThan(30_000);
    expect(changeU).toBeGreaterThan(0);
    expect(changeV / pixelDepth).toBeGreaterThan(changeU / pixelWidth * 6);
    expect(changeV / samples).toBeGreaterThan(0.05);
    expect(changeV / samples).toBeLessThan(1);
  });
});
