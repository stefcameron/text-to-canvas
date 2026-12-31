# Changelog

All notable changes to this project will be documented in this file.

The format is inspired from [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## UNRELEASED

### Changed

- Fixed bundlers that set the `browser` condition, such as Vite and Webpack, getting the UMD bundle instead of the documented ESM (`import`) or CJS (`require()`) one.
  - 🔺 A default import (`import textToCanvas from 'text-to-canvas'`) no longer works in these bundlers. This isn't considered a breaking change: the published API never had, documented, or intended a default export, and the import only worked because of this bug. Use named imports, or `import * as textToCanvas`.
- Fixed `<script src="//unpkg.com/text-to-canvas">` loading the CJS bundle, which fails in a browser, instead of the UMD one.
- Fixed `underline` and `strikethrough` ignoring their documented defaults when specified on a `Word` as an object while disabled in the base format (unspecified, `false`, or a `thickness` of `0`):
  - Without a `thickness` (e.g. `underline: { offset: 1 }`), the line wasn't drawn. Text formatted this way now gets the line it was missing.
  - With a `thickness` but no `color` or `offset`, the line was always black and had no font-specific offset. It now uses the text's color and the offset for its font, unless the base format customizes them.
- Fixed the first word measured after loading the library getting different font metrics from all others, which misplaced its underline, or its strikethrough with `vAlign: 'bottom'`, until the text was drawn again.
- Fixed `drawText()`, `splitWords()`, and `splitText()` leaving an extra saved state on the canvas context when there's nothing to lay out because the box's width or height, or the font size, is `<= 0`.

## v4.0.0

- __Breaking:__ Support for [line breaks](./README.md#line-breaks). Breaking because of Words containing characters and one or more line breaks being treated as a single line break (any additional characters ignored).
  - Also fixes a bug where line breaks were treated as space characters instead of breaking text to new lines.
- When inferring whitespace (`inferWhitespace` option of `splitWords()`), generated space characters now inherit the format of the previous word.
- New `DrawTextResults` exported type for the object returned by `drawText()` instead of relying on an inferred type which could too easily change without being noticed.
- New `DrawTextConfig.textWrap: TextWrap` config option to control whether [text wraps](./README.md#text-wrapping) at the horizontal boundaries of the render box.
  - Note that "clipping", spreadsheet-style, is a combination of `textWrap='none'` and `overflow=false` options.

## v3.0.1

- Fixed a bug where specifying any allowed property of `TextFormat.underline` or `TextFormat.strikethrough` as `undefined` was not resulting in the default behavior. `undefined` is treated as equivalent to the absence of the property.

## v3.0.0

- __Breaking:__ The `RenderSpec.textBaseline` property type has changed from `CanvasTextBaseline` to `RenderTextBaseline` which is a narrowing of possible baselines used for actual rendering.
- Added new `TextFormat.underline` and `TextFormat.strikethrough` options ([#600](https://github.com/stefcameron/text-to-canvas/pull/600))
  - Set to true to enable with all defaults, or specify an object with `{ color?, thickness?, offset? }` properties to have more customization.
  - By default, the thickness and offset scale with the font size based on `24px` font size (which yields a `1px` thick line that is just beneath the text for underline and centered on the text for strikethrough). This simply seemed to be the best balance for the handful of fonts that were tested (all fonts currently available in the demo app). Tweak as needed for the font(s) you will use.

## v2.0.0

- __Breaking:__ Updated minimum supported of Node to `>=22` and builds now target `ES2022` at minimum.

## v1.2.1

- Added warning in TypeScript/JSDoc for the exported `getTextHeight()` function about it not supporting multi-line text.

## v1.2.0

- New `strokeColor` and `strokeWidth` text formatting options to control the outline of the text ([#292](https://github.com/stefcameron/text-to-canvas/issues/292)).
  - Note that due to how the `strokeText()` and `measureText()` Canvas APIs work, the stroke is __not considered__ in text placement. Setting a large width will result in the stroke "bleeding" outside the text box.

## v1.1.2

- Fixed bug where `drawText()` config `fontColor` option was not being included in the base font format used to render the text ([#64](https://github.com/stefcameron/text-to-canvas/issues/64)).

## v1.1.1

### Changed

- README updated to include the new `overflow` option in the API docs.

## v1.1.0

### Added

- New `overflow?: boolean` config parameter for `drawText()` API: True (default) to allow overflow; false to clip text to box.

## v1.0.0

- First official release 🎉
