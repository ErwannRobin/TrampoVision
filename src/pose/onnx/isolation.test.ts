import { describe, expect, it } from 'vitest';
import vercel from '../../../vercel.json';
import { isolation } from '../../../vite.config';

describe('cross-origin isolation', () => {
  it('is asked for in the same words by the deployment and by the dev server, for every page and script', () => {
    const everywhere = vercel.headers.find((h) => h.source === '/(.*)');
    expect(Object.fromEntries(everywhere!.headers.map((h) => [h.key, h.value]))).toEqual(isolation);
  });
});
