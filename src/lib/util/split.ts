import { getTextFormat, getTextStyle } from './style';
import { isWhitespace, hasLineBreak, isLineBreak } from './whitespace';
import { justifyLine } from './justify';
import {
  PositionedWord,
  SplitTextProps,
  SplitWordsProps,
  RenderSpec,
  Word,
  WordMap,
  CanvasTextMetrics,
  TextFormat,
  CanvasRenderContext,
  TextMetricsLike,
  RenderTextBaseline,
} from '../model';
import { trimLine } from './trim';

// Hair space character for precise justification
const HAIR = '\u{200a}';

// for when we're inferring whitespace between words
const SPACE = ' ';

/**
 * Whether the canvas API being used supports the newer `fontBoundingBox*` properties or not.
 *
 * True if it does, false if not; undefined until we determine either way.
 *
 * Note about `fontBoundingBoxAscent/Descent`: Only later browsers support this and the Node-based
 *  `canvas` package does not. Having these properties will have a noticeable increase in performance
 *  on large pieces of text to render. Failing these, a fallback is used which involves
 *
 * @see https://developer.mozilla.org/en-US/docs/Web/API/TextMetrics
 * @see https://www.npmjs.com/package/canvas
 */
let fontBoundingBoxSupported: boolean | undefined;

/**
 * @private
 * Generates a word hash for use as a key in a `WordMap`.
 * @param word
 * @returns Hash.
 */
const _getWordHash = (word: Word) => {
  // NOTE: JSON.stringify() doesn't guarantee object property order so we convert the format
  //  object, and its nested objects, if any (only one level deep is necessary for now) into
  //  object entries (`[name, value]` tuples) to ensure a consistent hash
  return `${word.text}${
    word.format
      ? JSON.stringify(
          Object.entries(word.format).map(([name, propValue]) => {
            let value = propValue as unknown;
            if (
              (name === 'underline' || name === 'strikethrough') &&
              typeof propValue === 'object'
            ) {
              // must be underline or strikethrough format (nested) object
              value = Object.entries(propValue as object);
            }
            return [name, value];
          })
        )
      : ''
  }`;
};

/**
 * @private
 * Splits words into lines based on words that are single newline characters.
 * @param words Words to split into lines.
 * @param inferWhitespace True (default) if whitespace should be inferred (and injected)
 *  based on words; false if we're to assume the words already include all necessary whitespace.
 * @returns Words expressed as lines.
 * @throws {Error}
 */
const _splitIntoHardLines = (
  words: Array<Word>,
  inferWhitespace: boolean = true
): Array<Array<Word>> => {
  const lines: Array<Array<Word>> = [[]]; // start with an empty line
  let prevLine: Array<Word> | undefined; // line before the current line (1 line ago), if any
  let beforePrevLine: Array<Word> | undefined; // line before previous line (2 lines ago), if any

  let wasWhitespace = false; // true if previous word was whitespace
  words.forEach((word, wordIdx) => {
    // if it contains a line break, IGNORE everything else and consider it a SINGLE line break
    if (hasLineBreak(word.text)) {
      lines.push([]); // move to new line
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- because of TSC ridiculousness
      // @ts-ignore -- ridiculous TSC won't recognize Array.at() is a method
      prevLine = lines.at(-2); // one line ago
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- because of TSC ridiculousness
      // @ts-ignore -- ridiculous TSC won't recognize Array.at() is a method
      beforePrevLine = lines.at(-3); // two lines ago

      // if the previous line was empty, it's empty an line from multiple line break Words following
      //  one another (e.g. 'Lorem\n\nipsum'): give it a HAIR word so it gets some height and renders
      //  an empty line and make it inherit the same format as the last Word before it (on the line
      //  before it)
      if (prevLine && prevLine.length < 1) {
        // inherit the format of the last Word on that line, if it has a format
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- because of TSC ridiculousness
        // @ts-ignore -- ridiculous TSC won't recognize Array.at() is a method
        const { format } = beforePrevLine?.at(-1) || {};
        prevLine.push({
          text: HAIR,
          format: {
            ...format,
            // remove any underline/strikethrough so it doesn't render on a HAIR which is
            //  technically not whitespace which would otherwise be skipped
            underline: false,
            strikethrough: false,
          },
        });
      }
      wasWhitespace = true;
      return; // next `word`
    }

    if (isWhitespace(word.text)) {
      // whitespace OTHER THAN newlines since we checked for newlines above
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- because of TSC ridiculousness
      // @ts-ignore -- ridiculous TSC won't recognize Array.at() is a method
      lines.at(-1)?.push(word); // append to current line
      wasWhitespace = true;
      return; // next `word`
    }

    if (word.text === '') {
      return; // skip to next `word`
    }

    // looks like a non-empty, non-whitespace word at this point, so if it isn't the first
    //  word and the one before wasn't whitespace, insert a space
    if (inferWhitespace && !wasWhitespace && wordIdx > 0) {
      // append to current line
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- because of TSC ridiculousness
      // @ts-ignore -- ridiculous TSC won't recognize Array.at() is a method
      lines.at(-1)?.push({
        text: SPACE,
        // inherit format of previous Word on on current line, if it has a format
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- because of TSC ridiculousness
        // @ts-ignore -- ridiculous TSC won't recognize Array.at() is a method
        format: lines.at(-1)?.at(-1)?.format,
      });
    }

    // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- because of TSC ridiculousness
    // @ts-ignore -- ridiculous TSC won't recognize Array.at() is a method
    lines.at(-1)?.push(word); // append to current line
    wasWhitespace = false;
  });

  return lines;
};

/**
 * @private
 * Helper for `splitWords()` that takes the words that have been wrapped into lines and
 *  determines their positions on canvas for future rendering based on alignment settings.
 * @param params
 * @returns Results to return via `splitWords()`
 */
const _generateSpec = ({
  wrappedLines,
  wordMap,
  positioning: {
    width: boxWidth,
    height: boxHeight,
    x: boxX = 0,
    y: boxY = 0,
    align,
    vAlign,
  },
}: {
  /** Words organized/wrapped into lines to be rendered. */
  wrappedLines: Array<Array<Word>>;

  /** Map of Word to measured dimensions (px) as it would be rendered. */
  wordMap: WordMap;

  /**
   * Details on where to render the Words onto canvas. These parameters ultimately come
   *  from `SplitWordsProps`, and they come from `DrawTextConfig`.
   */
  positioning: {
    width: SplitWordsProps['width'];
    // NOTE: height does NOT constrain the text; used only for vertical alignment
    height: SplitWordsProps['height'];
    x: SplitWordsProps['x'];
    y: SplitWordsProps['y'];
    align?: SplitWordsProps['align'];
    vAlign?: SplitWordsProps['vAlign'];
  };
}): RenderSpec => {
  const xEnd = boxX + boxWidth;
  const yEnd = boxY + boxHeight;

  // NOTE: using __font__ ascent/descent to account for all possible characters in the font
  //  so that lines with ascenders but no descenders, or vice versa, are all properly
  //  aligned to the baseline, and so that lines aren't scrunched
  // NOTE: even for middle vertical alignment, we want to use the __font__ ascent/descent
  //  so that words, per line, are still aligned to the baseline (as much as possible; if
  //  each word has a different font size, then things will still be offset, but for the
  //  same font size, the baseline should match from left to right)
  const getHeight = (word: Word): number =>
    // NOTE: `metrics` must exist as every `word` MUST have been measured at this point
    word.metrics!.fontBoundingBoxAscent + word.metrics!.fontBoundingBoxDescent;

  // max height per line
  const lineHeights = wrappedLines.map((line) =>
    line.reduce((acc, word) => {
      return Math.max(acc, getHeight(word));
    }, 0)
  );
  const totalHeight = lineHeights.reduce((acc, h) => acc + h, 0);

  // vertical alignment (defaults to middle)
  let lineY: number;
  let textBaseline: RenderTextBaseline;
  if (vAlign === 'top') {
    textBaseline = 'top';
    lineY = boxY;
  } else if (vAlign === 'bottom') {
    textBaseline = 'bottom';
    lineY = yEnd - totalHeight;
  } else {
    // middle
    textBaseline = 'top'; // YES, using 'top' baseline for 'middle' v-align
    lineY = boxY + boxHeight / 2 - totalHeight / 2;
  }

  const lines = wrappedLines.map((line, lineIdx): Array<PositionedWord> => {
    const lineWidth = line.reduce(
      // NOTE: `metrics` must exist as every `word` MUST have been measured at this point
      (acc, word) => acc + word.metrics!.width,
      0
    );
    const lineHeight = lineHeights[lineIdx];

    // horizontal alignment (defaults to center)
    let lineX: number;
    if (align === 'right') {
      lineX = xEnd - lineWidth;
    } else if (align === 'left') {
      lineX = boxX;
    } else {
      // center
      lineX = boxX + boxWidth / 2 - lineWidth / 2;
    }

    let wordX = lineX;
    const posWords = line.map((word): PositionedWord => {
      // NOTE: `word.metrics` and `wordMap.get(hash)` must exist as every `word` MUST have
      //  been measured at this point

      const hash = _getWordHash(word);
      const { format } = wordMap.get(hash)!;
      const x = wordX;
      const height = getHeight(word);

      // vertical alignment (defaults to middle)
      let y: number;
      if (vAlign === 'top') {
        y = lineY;
      } else if (vAlign === 'bottom') {
        y = lineY + lineHeight;
      } else {
        // middle
        y = lineY + (lineHeight - height) / 2;
      }

      wordX += word.metrics!.width;
      return {
        word,
        format, // undefined IF base formatting should be used when rendering (i.e. `word.format` is undefined)
        x,
        y,
        width: word.metrics!.width,
        height,
        isWhitespace: isWhitespace(word.text),
      };
    });

    lineY += lineHeight;
    return posWords;
  });

  return {
    lines,
    textBaseline,
    textAlign: 'left', // always per current algorithm
    width: boxWidth,
    height: totalHeight,
  };
};

/**
 * @private
 * Replacer for use with `JSON.stringify()` to deal with `TextMetrics` objects which
 *  only have getters/setters instead of value-based properties.
 * @param key Key being processed in `this`.
 * @param value Value of `key` in `this`.
 * @returns Processed value to be serialized, or `undefined` to omit the `key` from the
 *  serialized object.
 */
// CAREFUL: use a `function`, not an arrow function, as stringify() sets its context to
//  the object being serialized on each call to the replacer
const _jsonReplacer = function (key: string, value: unknown) {
  if (key === 'metrics' && value && typeof value === 'object') {
    // NOTE: TextMetrics objects don't have own-enumerable properties; they only have getters,
    //  so we have to explicitly get the values we care about instead of spreading them into
    //  the new object
    const metrics: CanvasTextMetrics = value as CanvasTextMetrics;
    return {
      width: metrics.width,
      fontBoundingBoxAscent: metrics.fontBoundingBoxAscent,
      fontBoundingBoxDescent: metrics.fontBoundingBoxDescent,
    } satisfies TextMetricsLike;
  }

  return value;
};

/**
 * Serializes render specs to JSON for storage or for sending via `postMessage()`
 *  between the main thread and a Web Worker thread.
 *
 * This is primarily to help with the fact that `postMessage()` fails if given a native
 *  Canvas `TextMetrics` object to serialize somewhere in its `message` parameter.
 *
 * @param specs
 * @returns Specs serialized as JSON.
 */
export const specToJson = (specs: RenderSpec): string => {
  return JSON.stringify(specs, _jsonReplacer);
};

/**
 * Serializes a list of Words to JSON for storage or for sending via `postMessage()`
 *  between the main thread and a Web Worker thread.
 *
 * This is primarily to help with the fact that `postMessage()` fails if given a native
 *  Canvas `TextMetrics` object to serialize somewhere in its `message` parameter.
 *
 * @param words
 * @returns Words serialized as JSON.
 */
export const wordsToJson = (words: Array<Word>): string => {
  return JSON.stringify(words, _jsonReplacer);
};

/**
 * @private
 * Measures a Word in a rendering context, assigning its `TextMetrics` to its `metrics` property.
 * @returns The Word's width, in pixels.
 */
const _measureWord = ({
  ctx,
  word,
  wordMap,
  baseTextFormat,
}: {
  ctx: CanvasRenderContext;
  word: Word;
  wordMap: WordMap;
  baseTextFormat: TextFormat;
}): number => {
  const hash = _getWordHash(word);

  if (word.metrics) {
    // assume Word's text and format haven't changed since last measurement and metrics are good

    // make sure we have the metrics and full formatting cached for other identical Words
    if (!wordMap.has(hash)) {
      let format = undefined;
      if (word.format) {
        format = getTextFormat(word.format, baseTextFormat);
      }
      wordMap.set(hash, { metrics: word.metrics, format });
    }

    return word.metrics.width;
  }

  // check to see if we have already measured an identical Word
  if (wordMap.has(hash)) {
    const { metrics } = wordMap.get(hash)!; // will be there because of `if(has())` check
    word.metrics = metrics;
    return metrics.width;
  }

  let ctxSaved = false;

  let format = undefined;
  if (word.format) {
    ctx.save();
    ctxSaved = true;
    format = getTextFormat(word.format, baseTextFormat);
    ctx.font = getTextStyle(format); // `fontColor` is ignored as it has no effect on metrics
  }

  if (fontBoundingBoxSupported === undefined) {
    // determine this BEFORE measuring because the fallback changes the baseline, which all
    //  vertical metrics are relative to
    fontBoundingBoxSupported =
      typeof ctx.measureText(word.text).fontBoundingBoxAscent === 'number';
  }

  if (!fontBoundingBoxSupported) {
    // use fallback which comes close enough and still gives us properly-aligned text, albeit
    //  lines are a couple pixels tighter together
    if (!ctxSaved) {
      ctx.save();
      ctxSaved = true;
    }
    ctx.textBaseline = 'bottom';
  }

  // NOTE: this API does NOT account for the `lineWidth` used to add the stroke
  //  effect via `strokeText()`; the stroke will bleed out of the measured box
  const metrics = ctx.measureText(word.text);

  if (!fontBoundingBoxSupported) {
    // @ts-expect-error -- property doesn't exist; we need to polyfill it
    metrics.fontBoundingBoxAscent = metrics.actualBoundingBoxAscent;
    // @ts-expect-error -- property doesn't exist; we need to polyfill it
    metrics.fontBoundingBoxDescent = 0;
  }

  word.metrics = metrics;
  wordMap.set(hash, { metrics, format });

  if (ctxSaved) {
    ctx.restore();
  }

  return metrics.width;
};

/**
 * Splits Words into positioned lines of Words as they need to be rendred in 2D space,
 *  but does not render anything.
 *
 * 🔺 A {@link Word} that contains a newline character along with any other character(s), even if
 *  not whitespace characters or multiple newline characters, will be treated as a __single__
 *  newline character (i.e. hard break in the text). Use the {@link textToWords} function to
 *  correctly split a text `string` into a `Word[]` this way. Beware if providing your own `Word[]`.
 *
 * @param params
 * @returns Lines of positioned words to be rendered, and total height required to
 *  render all lines.
 */
export const splitWords = ({
  ctx,
  words,
  justify,
  format: baseFormat,
  inferWhitespace = true,
  textWrap = 'wrap',
  ...positioning // rest of params are related to positioning
}: SplitWordsProps): RenderSpec => {
  const wordMap: WordMap = new Map();
  const baseTextFormat = getTextFormat(baseFormat);
  const { width: boxWidth } = positioning;

  //// text measurement

  // measures an entire line's width up to the `boxWidth` as a max, unless `force=true`,
  //  in which case the entire line is measured regardless of `boxWidth`.
  //
  // - Returned `lineWidth` is width up to, but not including, the `splitPoint` (always <= `boxWidth`
  //   unless the first Word is too wide to fit, in which case `lineWidth` will be that Word's
  //   width even though it's > `boxWidth`).
  //   - If `force=true`, will be the full width of the line regardless of `boxWidth` or `textWrap`.
  // - Returned `splitPoint` is index into `words` of the Word immediately FOLLOWING the last
  //   Word included in the `lineWidth` (and is `words.length` if all Words were included);
  //   `splitPoint` could also be thought of as the number of `words` included in the `lineWidth`.
  //   - If `force=true` or `textWrap='none'`, will always be `words.length`.
  const measureLine = (
    lineWords: Array<Word>,
    force: boolean = false
  ): {
    lineWidth: number;
    splitPoint: number;
  } => {
    let lineWidth = 0;
    let splitPoint = 0;
    lineWords.every((word, idx) => {
      const wordWidth = _measureWord({ ctx, word, wordMap, baseTextFormat });
      if (!force && textWrap !== 'none' && lineWidth + wordWidth > boxWidth) {
        // at minimum, MUST include at least first Word, even if it's wider than box width
        if (idx === 0) {
          splitPoint = 1;
          lineWidth = wordWidth;
        }
        // else, `lineWidth` already includes at least one Word so this current Word will
        //  be the `splitPoint` such that `lineWidth` remains < `boxWidth`

        return false; // break
      }

      splitPoint++;
      lineWidth += wordWidth;
      return true; // next
    });

    return { lineWidth, splitPoint };
  };

  //// main

  // start by trimming the `words` to remove any whitespace at either end, then split the `words`
  //  into an initial set of lines dictated by explicit hard breaks, if any (if none, we'll have
  //  one super long line)
  const hardLines = _splitIntoHardLines(
    trimLine(words).trimmedLine,
    inferWhitespace
  );

  if (
    hardLines.length <= 0 ||
    boxWidth <= 0 ||
    positioning.height <= 0 ||
    (baseFormat &&
      typeof baseFormat.fontSize === 'number' &&
      baseFormat.fontSize <= 0)
  ) {
    // width or height or font size cannot be 0, or there are no lines after trimming
    return {
      lines: [],
      textAlign: 'center',
      textBaseline: 'top',
      width: positioning.width,
      height: 0,
    };
  }

  // NOTE: save only once we're past the early return above, which doesn't restore
  ctx.save();
  ctx.font = getTextStyle(baseTextFormat);

  const hairWidth = justify
    ? _measureWord({ ctx, word: { text: HAIR }, wordMap, baseTextFormat })
    : 0;
  const wrappedLines: Array<Array<Word>> = [];

  // now further wrap every hard line to make sure it fits within the `boxWidth`, down to a
  //  MINIMUM of 1 Word per line
  for (const hardLine of hardLines) {
    let { splitPoint } = measureLine(hardLine);

    // if not wrapping, we're done; if the line fits, we're done; else, we have to break it down
    //  further to fit as best as we can (i.e. MIN one word per line, no breaks within words, no
    //  leading/pending whitespace)
    if (textWrap !== 'wrap' || splitPoint >= hardLine.length) {
      wrappedLines.push(hardLine);
    } else {
      // shallow clone because we're going to break this line down further to get the best fit
      let softLine = hardLine.concat();
      while (splitPoint < softLine.length) {
        // right-trim what we split off in case we split just after some whitespace
        const splitLine = trimLine(
          softLine.slice(0, splitPoint),
          'right'
        ).trimmedLine;
        wrappedLines.push(splitLine);

        // left-trim what remains in case we split just before some whitespace
        softLine = trimLine(softLine.slice(splitPoint), 'left').trimmedLine;
        ({ splitPoint } = measureLine(softLine));
      }

      // get the last bit of the `softLine`
      // NOTE: since we started by timming the entire line, and we just left-trimmed
      //  what remained of `softLine`, there should be no need to trim again
      wrappedLines.push(softLine);
    }
  }

  // never justify a single line because there's no other line to visually justify it to
  if (textWrap === 'wrap' && justify && wrappedLines.length > 1) {
    wrappedLines.forEach((wrappedLine, idx) => {
      // never justify the last line (common in text editors)
      if (idx < wrappedLines.length - 1) {
        const justifiedLine = justifyLine({
          line: wrappedLine,
          spaceWidth: hairWidth,
          spaceChar: HAIR,
          boxWidth,
        });

        // make sure any new Words used for justification get measured so we're able to
        //  position them later when we generate the render spec
        measureLine(justifiedLine, true);
        wrappedLines[idx] = justifiedLine;
      }
    });
  }

  const spec = _generateSpec({
    wrappedLines,
    wordMap,
    positioning,
  });

  ctx.restore();
  return spec;
};

/**
 * Converts a string of text containing words and whitespace, as well as line breaks
 *  (LF, LS, or PS; all are normalized to LF), into a `Word[]` that can be given to
 *  `splitWords()`.
 * @param text String to convert into Words.
 * @returns Converted text.
 */
export const textToWords = (text: string) => {
  const words: Array<Word> = [];

  // split the `text` into a series of Words, preserving whitespace
  let word: Word | undefined = undefined;
  let wasWhitespace = false;
  Array.from(text.trim()).forEach((c) => {
    if (c === '\r') {
      return; // ignore it, expecting an LF (\n) to follow, Windows-style
    }

    const charIsWhitespace = isWhitespace(c);

    // if the character is either whitespace when we didn't have whitespace before, or
    //  not whitespace and we did have it, or is whitespace and we did have it, consider
    //  it a word boundary; this works for newlines as well because newlines are whitespace
    if (
      (charIsWhitespace && !wasWhitespace) ||
      (!charIsWhitespace && wasWhitespace) ||
      (charIsWhitespace && wasWhitespace)
    ) {
      // save current `word`, if any, and start new `word`
      wasWhitespace = charIsWhitespace;
      if (word) {
        words.push(word);
      }
      // start new word, which is either whitespace or first char of next word; if it's a supported
      //  line break character, normalize it to LF
      word = { text: isLineBreak(c) ? '\n' : c };
    } else {
      // accumulate into current `word` (either a printable character or a whitespace character)
      if (!word) {
        word = { text: '' };
      }
      word.text += c;
    }
  });

  // make sure we have the last word! ;)
  if (word) {
    words.push(word);
  }

  return words;
};

/**
 * Splits plain text into lines in the order in which they should be rendered, top-down,
 *  preserving whitespace __only within the text__ (whitespace on either end is trimmed).
 */
export const splitText = ({ text, ...params }: SplitTextProps): string[] => {
  const words = textToWords(text);

  const results = splitWords({
    ...params,
    words,
    inferWhitespace: false,
  });

  return results.lines.map((line) =>
    line.map(({ word: { text: t } }) => t).join('')
  );
};
