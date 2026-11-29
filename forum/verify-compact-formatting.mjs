import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSync } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.document = dom.window.document;
globalThis.DOMParser = dom.window.DOMParser;
globalThis.Node = dom.window.Node;
globalThis.Element = dom.window.Element;
globalThis.HTMLElement = dom.window.HTMLElement;

const bundleDirectory = mkdtempSync(join(tmpdir(), 'capubbs-compact-formatting-'));
const bundlePath = join(bundleDirectory, 'bundle.mjs');
const { outputFiles } = buildSync({
  bundle: true,
  define: { 'import.meta.env': '{}' },
  format: 'esm',
  platform: 'browser',
  stdin: {
    contents: "export { compactRichTextFormatting } from './src/components/editor/RichTextEditor.compactFormatting';",
    loader: 'ts',
    resolveDir: dirname(fileURLToPath(import.meta.url)),
  },
  write: false,
});
writeFileSync(bundlePath, outputFiles[0].text);
const { compactRichTextFormatting: compact } = await import(pathToFileURL(bundlePath).href);
rmSync(bundleDirectory, { force: true, recursive: true });

const wordParagraph = (text) => '<p style="margin:0cm;text-align:justify;font-size:10.5pt;font-family:等线;text-indent:24pt;line-height:150%">'
  + `<span style="font-size:12pt;line-height:150%;font-family:宋体;color:#333333">${text}</span>`
  + '<span style="font-size:12pt;line-height:150%;font-family:宋体;color:#333333">2026</span>'
  + '<span style="font-size:12pt;line-height:150%;font-family:宋体;color:#333333">年。</span></p>';

// Consecutive Word paragraphs with the same formatting share one wrapper; runs merge into plain text.
const wordHtml = Array.from({ length: 200 }, (_, index) => wordParagraph(`第 ${index + 1} 段`)).join('');
const compacted = compact(wordHtml);
assert.ok(compacted.length < wordHtml.length / 4, `expected a large reduction, got ${compacted.length} / ${wordHtml.length}`);
assert.equal(compacted.match(/<div /g)?.length, 1);
assert.match(compacted, /^<div style="[^"]*font-size: 12pt[^"]*"><p style="margin: 0cm;">第 1 段2026年。<\/p><p style="margin: 0cm;">第 2 段2026年。<\/p>/);
assert.doesNotMatch(compacted, /<span/);
for (const property of ['text-align: justify', 'font-family: 宋体', 'text-indent: 24pt', 'line-height: 150%', 'color: rgb(51, 51, 51)']) {
  assert.ok(compacted.slice(0, compacted.indexOf('>')).includes(property), `wrapper must carry ${property}`);
}
assert.equal(compact(compacted), compacted, 'compacting must be idempotent');

// Paragraphs with different formatting stay separate.
assert.equal(compact('<p style="color:red">a</p><p style="color:blue">b</p>'), '<p style="color:red">a</p><p style="color:blue">b</p>');

// Adjacent identical runs merge, line breaks inside are kept, different runs stay.
assert.equal(
  compact('<p><span style="color:red">a<br></span><span style="color:red">b</span><span style="color:blue">c</span></p>'),
  '<p><span style="color:red">a<br>b</span><span style="color:blue">c</span></p>',
);

// Values whose meaning depends on the element are never moved or dropped.
assert.equal(compact('<p style="text-indent:2em"><span style="font-size:12pt;color:red">x</span></p>'), '<p style="text-indent: 2em; color: red;"><span style="font-size: 12pt;">x</span></p>');
assert.equal(compact('<p style="line-height:150%"><span style="font-size:12pt;color:red">x</span></p>'), '<p style="line-height: 150%; color: red;"><span style="font-size: 12pt;">x</span></p>');
assert.equal(compact('<div style="font-size:1.2em"><span style="font-size:1.2em">x</span></div>'), '<div style="font-size:1.2em"><span style="font-size:1.2em">x</span></div>');
assert.equal(compact('<p><span style="text-align:center;color:red">x</span></p>'), '<p style="color: red;"><span style="text-align: center;">x</span></p>');

// Elements whose default style overrides an inherited value keep their declarations.
assert.equal(compact('<div style="font-weight:700"><b><span style="font-weight:700">x</span></b></div>'), '<div style="font-weight:700"><b><span style="font-weight:700">x</span></b></div>');

// Elements with classes or data (mentions, quotes), pre blocks and galleries are left alone.
const mentions = '<p style="color:red"><span class="mention" data-user="a" style="color:red">@a</span><span class="mention" data-user="a" style="color:red">@a</span></p>';
assert.equal(compact(mentions), mentions);
const opaque = '<div style="color:red"><pre><span style="color:red">a</span><span style="color:red">b</span></pre><gallery title="g"><img src="/a.png"></gallery></div>';
assert.equal(compact(opaque), opaque);

console.log('compact formatting checks passed');
