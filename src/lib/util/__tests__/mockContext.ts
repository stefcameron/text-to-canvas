import { CanvasRenderContext } from '../../model';

const ASCENT = 10;
const DESCENT = 4;

/**
 * Creates a minimal 2D context for testing layout without a real canvas. Every character is
 *  10px wide. As in browsers, vertical metrics are relative to the current `textBaseline`.
 * @param options
 * @returns Mock context, and `getSaveDepth()` for the number of unmatched `save()` calls.
 */
export const createMockContext = ({
  fontBoundingBox = true,
}: {
  /** False to mimic a canvas that doesn't support the `fontBoundingBox*` metrics. */
  fontBoundingBox?: boolean;
} = {}) => {
  const saved: Array<{ font: string; textBaseline: string }> = [];
  const mock = {
    font: '10px sans-serif',
    textBaseline: 'alphabetic',
    save() {
      saved.push({ font: mock.font, textBaseline: mock.textBaseline });
    },
    restore() {
      Object.assign(mock, saved.pop());
    },
    measureText(text: string) {
      const shift = mock.textBaseline === 'bottom' ? DESCENT : 0;
      const ascent = ASCENT + shift;
      const descent = DESCENT - shift;
      return {
        width: text.length * 10,
        actualBoundingBoxAscent: ascent,
        actualBoundingBoxDescent: descent,
        ...(fontBoundingBox
          ? { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent }
          : {}),
      };
    },
  };

  return {
    ctx: mock as unknown as CanvasRenderContext,
    getSaveDepth: () => saved.length,
  };
};
