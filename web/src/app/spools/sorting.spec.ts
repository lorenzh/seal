import { describe, expect, it } from 'vitest';
import type { Spool } from '../api/types';
import { type ColorName, colorName, type Sort, sortSpools, withColors } from './sorting';

const spool = (name: string, remainingGrams: number, color: string): Spool => ({
  ...{ id: name, name, remainingGrams, color, filamentProfile: 'PLA', prints: [] },
});
const SPOOLS = [
  spool('White', 0, '#f4f4f2'),
  spool('Brown', 800, '#6f4a32'),
  spool('Blue', 200, '#8ec9ee'),
  spool('Black', 1000, '#1c1c1e'),
];
const names = (sort: Sort) => sortSpools(SPOOLS, sort).map(({ name }) => name);

describe('spools', () => {
  it('finds the everyday name of a color', () => {
    const colors = {
      ...{ '#f3f0e8': 'White', '#9a9a96': 'Grey', '#1c1c1e': 'Black', '#6f4a32': 'Brown' },
      ...{ '#c8281e': 'Red', '#f2a99a': 'Pink', '#ff8800': 'Orange', '#ffd800': 'Yellow' },
      ...{ '#9ddc8a': 'Green', '#8ec9ee': 'Blue', '#1a237e': 'Blue', '#7b3fb5': 'Purple' },
    };
    for (const [hex, name] of Object.entries(colors)) expect(colorName(hex), hex).toBe(name);
    expect(colorName('')).toBeUndefined();
  });

  it('shows several colors at once, and all without a choice', () => {
    const shown = (...colors: ColorName[]) =>
      withColors([...SPOOLS, spool('Unknown', 500, '')], new Set(colors)).map(({ name }) => name);
    expect(shown('Black', 'Blue')).toEqual(['Blue', 'Black']);
    expect(shown('Red')).toEqual([]);
    expect(shown()).toHaveLength(5);
  });

  it('keeps empty spools at the end in every order', () => {
    expect(names('name')).toEqual(['Black', 'Blue', 'Brown', 'White']);
    expect(names('most')).toEqual(['Black', 'Brown', 'Blue', 'White']);
    expect(names('least')).toEqual(['Blue', 'Brown', 'Black', 'White']);
    expect(names('color')).toEqual(['Black', 'Brown', 'Blue', 'White']);
    expect(names('newest')).toEqual(['Black', 'Blue', 'Brown', 'White']);
  });
});
