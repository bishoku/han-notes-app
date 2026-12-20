import { expect, it } from 'vitest';
import { indexingPolicy } from '../../ai/indexingPolicy';

it('limits concurrency while typing, hidden, on small devices and in eco mode', () => {
  expect(indexingPolicy('performance', 16, 8, 23, true, false)).toMatchObject({ batch: 1, parallel: false });
  expect(indexingPolicy('performance', 16, 8, 23, false, true).parallel).toBe(false);
  expect(indexingPolicy('eco', 16, 8, 23, false, false).parallel).toBe(false);
  expect(indexingPolicy('balanced', 16, 4, 278, false, false).parallel).toBe(false);
  expect(indexingPolicy('performance', 2, 8, 23, false, false).parallel).toBe(false);
  expect(indexingPolicy('balanced', 8, 8, 118, false, false).parallel).toBe(true);
  expect(indexingPolicy('performance', 4, 8, 23, false, false).parallel).toBe(true);
});
