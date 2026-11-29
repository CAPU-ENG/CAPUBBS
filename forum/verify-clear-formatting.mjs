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

const bundleDirectory = mkdtempSync(join(tmpdir(), 'capubbs-clear-formatting-'));
const bundlePath = join(bundleDirectory, 'bundle.mjs');
const { outputFiles } = buildSync({
  bundle: true,
  define: { 'import.meta.env': '{}' },
  format: 'esm',
  platform: 'browser',
  stdin: {
    contents: "export { clearRichTextFormatting } from './src/components/editor/RichTextEditor.clearFormatting';",
    loader: 'ts',
    resolveDir: dirname(fileURLToPath(import.meta.url)),
  },
  write: false,
});
writeFileSync(bundlePath, outputFiles[0].text);
const { clearRichTextFormatting } = await import(pathToFileURL(bundlePath).href);
rmSync(bundleDirectory, { force: true, recursive: true });

// Word-style paragraphs: styles, classes, spans and Office tags are dropped; paragraphs become lines.
const wordStyle = 'font-family:&quot;微软雅黑&quot;,sans-serif;mso-bidi-font-family:&quot;Times New Roman&quot;;color:#1F2937;mso-themecolor:text1';
const wordParagraph = (text) => `<p class="MsoNormal" style="margin:0cm;line-height:150%;mso-pagination:widow-orphan">
  <span lang="EN-US" style="${wordStyle}">${text}</span><span style="${wordStyle}"><o:p></o:p></span></p>`;
const wordHtml = Array.from({ length: 200 }, (_, index) => wordParagraph(`第 ${index + 1} 段 &lt;正文&gt;`)).join('\n');
const cleared = clearRichTextFormatting(wordHtml);
assert.ok(cleared.length < wordHtml.length / 5, 'clearing Word formatting must shrink the content substantially');
assert.ok(cleared.startsWith('第 1 段 &lt;正文&gt;<br>第 2 段 &lt;正文&gt;<br>'), cleared.slice(0, 80));
assert.ok(cleared.endsWith('第 200 段 &lt;正文&gt;'));
assert.doesNotMatch(cleared, /style=|class=|<span|<p|<o:p/);

// Inline formatting is flattened; explicit line breaks are kept.
assert.equal(
  clearRichTextFormatting('<b>粗体</b> <font color="red">红色</font><br>下一行<br><br>空行后'),
  '粗体 红色<br>下一行<br><br>空行后',
);

// Lists keep their markers, table cells stay on one row.
assert.equal(
  clearRichTextFormatting('<ul><li>甲</li><li>乙</li></ul><ol start="3"><li>丙</li><li>丁</li></ol>'),
  '• 甲<br>• 乙<br>3. 丙<br>4. 丁',
);
assert.equal(
  clearRichTextFormatting('<table><tr><td style="border:1px solid">A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table>'),
  'A&nbsp;&nbsp;&nbsp;&nbsp;B<br>C&nbsp;&nbsp;&nbsp;&nbsp;D',
);

// Images keep only src/alt; scripts, styles and javascript: images are removed.
assert.equal(
  clearRichTextFormatting('<p>图前<img src="/bbs/images/a.png" alt="图" style="width:300px" class="x">图后</p><style>p{color:red}</style><script>alert(1)</script><img src="javascript:alert(1)">'),
  '图前<img src="/bbs/images/a.png" alt="图">图后',
);

// Preformatted text keeps its whitespace.
assert.equal(clearRichTextFormatting('<pre>a  b\nc</pre>'), 'a  b<br>c');

// Galleries are preserved as gallery tags.
const gallery = '<gallery title="相册"><img src="/a.png"><img src="/b.png"></gallery>';
assert.match(clearRichTextFormatting(`<p>前</p>${gallery}<p>后</p>`), /^前<br><gallery title="相册">.*<\/gallery><br>后$/);

console.log('clear formatting checks passed');
