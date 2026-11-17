import { describe, expect, it } from 'vitest';
import {
  catenaryDroop,
  smallSagApprox,
  solveCatenary,
} from './catenary';

describe('catenary', () => {
  it('弧长方程残差 < 1e-6', () => {
    for (const span of [0.6, 1.04, 2.0]) {
      for (const slack of [0.03, 0.1, 0.16, 0.3]) {
        const arc = span * (1 + slack);
        const c = solveCatenary(span, arc);
        const residual = Math.abs(2 * c.a * Math.sinh(span / (2 * c.a)) - arc);
        expect(residual).toBeLessThan(1e-6);
      }
    }
  });

  it('小垂度近似误差 < 2%（slack 3%）', () => {
    const span = 1.04;
    const slack = 0.03;
    const c = solveCatenary(span, span * (1 + slack));
    const approx = smallSagApprox(span, slack);
    expect(Math.abs(c.sag - approx) / approx).toBeLessThan(0.02);
  });

  it('垂度随 slack 单调增', () => {
    const span = 1.04;
    const a = solveCatenary(span, span * 1.1).sag;
    const b = solveCatenary(span, span * 1.2).sag;
    expect(b).toBeGreaterThan(a);
  });

  it('droop 端点为 0、中心等于 sag', () => {
    const span = 1.04;
    const c = solveCatenary(span, span * 1.16);
    expect(catenaryDroop(-span / 2, c)).toBeCloseTo(0, 9);
    expect(catenaryDroop(span / 2, c)).toBeCloseTo(0, 9);
    expect(catenaryDroop(0, c)).toBeCloseTo(c.sag, 9);
  });

  it('弧长不超过跨度时垂度为 0', () => {
    const c = solveCatenary(1, 1);
    expect(c.sag).toBe(0);
    expect(catenaryDroop(0, c)).toBe(0);
  });
});