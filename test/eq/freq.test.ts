import { describe, it, expect } from 'vitest';
import {
  MIN_DB,
  cAbs,
  cArg,
  cDiv,
  cExpJ,
  cMul,
  complex,
  dbToLin,
  defaultFreqGrid,
  linToDb,
  logFreqGrid,
  multiplyResponse,
  toMagnitudePhase,
  unityResponse,
  unwrapPhaseDeg,
  wrapPhaseDeg,
} from '../../src/eq/freq.ts';

describe('logFreqGrid', () => {
  it('spans the limits with a constant ratio', () => {
    const grid = logFreqGrid(5, 96000, 600);
    expect(grid.length).toBe(600);
    expect(grid[0]).toBe(5);
    expect(grid[599]).toBe(96000);
    const ratio = grid[1] / grid[0];
    for (let i = 1; i < grid.length; i++) {
      expect(grid[i]).toBeGreaterThan(grid[i - 1]);
      expect(grid[i] / grid[i - 1]).toBeCloseTo(ratio, 9);
    }
  });

  it('handles degenerate input without throwing', () => {
    expect(logFreqGrid(5, 100, 0).length).toBe(0);
    expect(logFreqGrid(0, 100, 10).length).toBe(0);
    expect(logFreqGrid(200, 100, 10).length).toBe(0);
    expect(Array.from(logFreqGrid(20, 100, 1))).toEqual([20]);
  });

  it('defaults to 5 Hz .. Nyquist', () => {
    const grid = defaultFreqGrid(192000);
    expect(grid.length).toBe(600);
    expect(grid[0]).toBe(5);
    expect(grid[grid.length - 1]).toBe(96000);
  });
});

describe('complex helpers', () => {
  it('multiplies and divides', () => {
    const a = complex(1, 2);
    const b = complex(3, -4);
    expect(cMul(a, b)).toEqual({ re: 11, im: 2 });
    const q = cDiv(cMul(a, b), b);
    expect(q.re).toBeCloseTo(1, 12);
    expect(q.im).toBeCloseTo(2, 12);
  });

  it('converts between polar and cartesian', () => {
    const z = cExpJ(Math.PI / 3);
    expect(cAbs(z)).toBeCloseTo(1, 12);
    expect(cArg(z)).toBeCloseTo(Math.PI / 3, 12);
  });
});

describe('level and phase helpers', () => {
  it('converts dB', () => {
    expect(linToDb(1)).toBe(0);
    expect(linToDb(10)).toBeCloseTo(20, 12);
    expect(linToDb(0)).toBe(MIN_DB);
    expect(dbToLin(-6.020599913279624)).toBeCloseTo(0.5, 12);
  });

  it('wraps and unwraps phase', () => {
    expect(wrapPhaseDeg(190)).toBe(-170);
    expect(wrapPhaseDeg(-190)).toBe(170);
    expect(wrapPhaseDeg(180)).toBe(180);
    expect(Array.from(unwrapPhaseDeg([170, -170, -150, 160]))).toEqual([170, 190, 210, 160]);
  });

  it('cascades responses', () => {
    const a = unityResponse(2);
    const b = { re: Float64Array.from([0, 2]), im: Float64Array.from([1, 0]) };
    multiplyResponse(a, b);
    multiplyResponse(a, b);
    const r = toMagnitudePhase([100, 200], a);
    expect(r.magnitude[0]).toBeCloseTo(0, 12);
    expect(Math.abs(r.phase[0])).toBeCloseTo(180, 9);
    expect(r.magnitude[1]).toBeCloseTo(linToDb(4), 12);
    expect(r.phase[1]).toBeCloseTo(0, 12);
  });
});
