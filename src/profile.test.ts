import { expect, it } from 'vitest';
import { nearest } from './profile';

it('finds the closest point of the path', () => {
    const dist = [0, 10, 24, 34];
    expect([-5, 0, 4, 6, 16, 18, 33, 99].map((d) => nearest(dist, d))).toEqual([0, 0, 0, 1, 1, 2, 3, 3]);
    expect(nearest([0], 12)).toBe(0);
});
