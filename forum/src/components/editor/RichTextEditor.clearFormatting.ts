import { serializeGalleryTags } from '../../utils/galleryTag';
import { stripEditorGalleryEditControls } from './RichTextEditor.gallery';

const skippedTags = new Set([
  'button', 'head', 'iframe', 'link', 'meta', 'noscript', 'object', 'script',
  'select', 'style', 'template', 'textarea', 'title', 'xml',
]);
const blockTags = new Set([
  'address', 'article', 'aside', 'blockquote', 'caption', 'dd', 'details', 'div',
  'dl', 'dt', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary',
  'table', 'tbody', 'tfoot', 'thead', 'tr', 'ul',
]);

// Rebuilds editor HTML as plain text with line breaks. Images and galleries are
// kept as content; every font, color, layout and Word-specific style is dropped.
export function clearRichTextFormatting(html: string) {
  const template = document.createElement('template');
  template.innerHTML = serializeGalleryTags(stripEditorGalleryEditControls(html));

  const raw: string[] = [];
  let output = '';
  const endsWithBreak = () => output === '' || output.endsWith('\n');
  const lineBreak = () => {
    if (!endsWithBreak()) output += '\n';
  };
  const appendRaw = (markup: string) => {
    output += `\u0000${raw.length}\u0000`;
    raw.push(markup);
  };

  const walk = (node: Node, preformatted: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      let text = node.textContent ?? '';
      if (!preformatted) {
        text = text.replace(/[\t\n\r\f ]+/g, ' ');
        if (endsWithBreak() || output.endsWith(' ')) text = text.replace(/^ /, '');
      }
      output += escapeHtml(text);
      return;
    }
    if (!(node instanceof Element)) return;

    const tagName = node.tagName.toLowerCase();
    if (skippedTags.has(tagName)) return;
    if (tagName === 'br') {
      output = output.replace(/ $/, '');
      output += '\n';
      return;
    }
    if (tagName === 'gallery') {
      appendRaw(node.outerHTML.replace(/\s*\n\s*/g, ' '));
      return;
    }
    if (tagName === 'img') {
      const src = node.getAttribute('src')?.trim() ?? '';
      if (!src || /^(?:java|vb)script:/i.test(src)) return;
      const alt = node.getAttribute('alt')?.trim();
      appendRaw(`<img src="${escapeHtml(src)}"${alt ? ` alt="${escapeHtml(alt)}"` : ''}>`);
      return;
    }

    const isBlock = blockTags.has(tagName);
    if (isBlock) {
      output = output.replace(/ $/, '');
      lineBreak();
    }
    if (tagName === 'li') {
      const list = node.parentElement;
      if (list?.tagName.toLowerCase() === 'ol') {
        const start = Number.parseInt(list.getAttribute('start') ?? '1', 10);
        const index = Array.from(list.children).filter((child) => child.tagName.toLowerCase() === 'li').indexOf(node);
        output += `${(Number.isFinite(start) ? start : 1) + index}. `;
      } else {
        output += '• ';
      }
    }
    if ((tagName === 'td' || tagName === 'th') && node.previousElementSibling) {
      output = output.replace(/ $/, '');
      output += '\t';
    }

    const childPreformatted = preformatted || tagName === 'pre';
    node.childNodes.forEach((child) => walk(child, childPreformatted));

    if (isBlock) {
      output = output.replace(/ $/, '');
      lineBreak();
    }
  };

  template.content.childNodes.forEach((child) => walk(child, false));

  return output
    .replace(/^\n+|\n+$/g, '')
    .replace(/\n/g, '<br>')
    .replace(/\t/g, '&nbsp;&nbsp;&nbsp;&nbsp;')
    .replace(/\u0000(\d+)\u0000/g, (_, index: string) => raw[Number(index)] ?? '');
}

function escapeHtml(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
