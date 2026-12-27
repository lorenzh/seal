import { describe, expect, it } from 'vitest';
import type { Scale } from '../api/types';
import { heightOf, valueAtHeight, valueText } from './reading';

const scale: Extract<Scale, { kind: 'height' }> = {
  ...{ kind: 'height', start: 0, perMillimeter: 0.002, millimeters: 50 },
};

describe('reading a calibration', () => {
  it('turns a height into the value printed there', () => {
    expect(valueAtHeight(scale, 23.5)).toBe(0.047);
    expect(valueAtHeight({ ...scale, start: 0.1 }, 10)).toBe(0.12);
  });

  it('finds the height of a suggested value', () => {
    expect(heightOf(scale, 0.047)).toBe(23.5);
  });

  it('names the unit where there is one', () => {
    expect(valueText('temperature', 210)).toBe('210 °C');
    expect(valueText('flow', 0.99)).toBe('0.99');
  });
});
