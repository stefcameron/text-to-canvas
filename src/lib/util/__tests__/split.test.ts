import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createMockContext } from './mockContext';

describe('splitWords', () => {
  let splitWords: typeof import('../split').splitWords;

  beforeEach(async () => {
    // support for font metrics is remembered at module level, so start fresh, as on page load
    vi.resetModules();
    ({ splitWords } = await import('../split'));
  });

  describe('font metrics', () => {
    const getMetrics = (ctx: ReturnType<typeof createMockContext>['ctx']) =>
      splitWords({
        ctx,
        words: [{ text: 'one' }, { text: 'two', format: { fontSize: 20 } }],
        x: 0,
        y: 0,
        width: 500,
        height: 100,
      }).lines[0].map(({ word: { metrics } }) => [
        metrics?.fontBoundingBoxAscent,
        metrics?.fontBoundingBoxDescent,
      ]);

    it('should measure the first word the same way as all others when supported', () => {
      const { ctx, getSaveDepth } = createMockContext();
      const expected = [
        [10, 4],
        [10, 4],
        [10, 4],
      ];
      expect(getMetrics(ctx)).toEqual(expected);
      expect(getMetrics(ctx)).toEqual(expected);
      expect(getSaveDepth()).toBe(0);
    });

    it('should use the fallback for every word when not supported', () => {
      const { ctx, getSaveDepth } = createMockContext({
        fontBoundingBox: false,
      });
      const expected = [
        [14, 0],
        [14, 0],
        [14, 0],
      ];
      expect(getMetrics(ctx)).toEqual(expected);
      expect(getMetrics(ctx)).toEqual(expected);
      expect(getSaveDepth()).toBe(0);
      expect(ctx.textBaseline).toBe('alphabetic');
    });
  });
});
