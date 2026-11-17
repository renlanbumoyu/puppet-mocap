export interface Catenary {
  a: number;
  span: number;
  arcLength: number;
  sag: number;
}

export function solveCatenary(span: number, arcLength: number): Catenary {
  if (span <= 0) throw new Error('span 必须为正');
  if (arcLength <= span) {
    return { a: Infinity, span, arcLength: span, sag: 0 };
  }
  const f = (a: number) => 2 * a * Math.sinh(span / (2 * a)) - arcLength;
  let lo = span * 0.05;
  let hi = span * 50;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) * 0.5;
    if (f(mid) > 0) lo = mid;
    else hi = mid;
  }
  const a = (lo + hi) * 0.5;
  const sag = a * (Math.cosh(span / (2 * a)) - 1);
  return { a, span, arcLength, sag };
}

export function catenaryDroop(x: number, c: Catenary): number {
  if (!Number.isFinite(c.a)) return 0;
  const half = c.span * 0.5;
  const clamped = Math.max(-half, Math.min(half, x));
  return c.a * Math.cosh(half / c.a) - c.a * Math.cosh(clamped / c.a);
}

export function smallSagApprox(span: number, slack: number): number {
  const delta = span * slack;
  return Math.sqrt((3 * span * delta) / 8);
}