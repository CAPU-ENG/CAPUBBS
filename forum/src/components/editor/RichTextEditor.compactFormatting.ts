import { serializeGalleryTags } from '../../utils/galleryTag';
import { stripEditorGalleryEditControls } from './RichTextEditor.gallery';

// Properties whose value children inherit, so a shared value can live on an ancestor.
const inheritedProperties = new Set([
  'color', 'direction', 'font-family', 'font-size', 'font-stretch', 'font-style',
  'font-variant', 'font-weight', 'letter-spacing', 'line-height', 'list-style-position',
  'list-style-type', 'text-align', 'text-indent', 'text-transform', 'visibility',
  'white-space', 'word-spacing',
]);
// Inherited, but only take effect on block containers; never lift them off inline elements.
const blockOnlyProperties = new Set(['text-align', 'text-indent']);
// Elements whose default styles do not set any inherited property.
const neutralTags = new Set(['div', 'p', 'span', 'u', 'ins', 's', 'strike', 'del', 'br', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'ul', 'ol', 'li', 'blockquote']);
// Default styles that override an inherited value, per tag.
const tagOverrides: Record<string, string[]> = {
  b: ['font-weight'], strong: ['font-weight'], i: ['font-style'], em: ['font-style'],
  h1: ['font-size', 'font-weight'], h2: ['font-size', 'font-weight'], h3: ['font-size', 'font-weight'],
  h4: ['font-size', 'font-weight'], h5: ['font-size', 'font-weight'], h6: ['font-size', 'font-weight'],
  small: ['font-size'], big: ['font-size'], sub: ['font-size'], sup: ['font-size'],
  th: ['font-weight', 'text-align'], center: ['text-align'],
  font: ['color', 'font-family', 'font-size'],
};
const mergeableInlineTags = new Set(['span', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'sub', 'sup', 'font']);
const groupableBlockTags = new Set(['p', 'div']);
const opaqueTags = new Set(['gallery', 'pre', 'script', 'style', 'template', 'textarea', 'code']);

type Declarations = Map<string, string>;

// Merges repeated formatting without changing how the content renders:
// identical adjacent inline runs are joined, a paragraph's single styled span is
// lifted onto the paragraph, consecutive paragraphs sharing the same inherited
// styles get one wrapper carrying them, and declarations equal to the inherited
// value are dropped.
export function compactRichTextFormatting(html: string) {
  const template = document.createElement('template');
  template.innerHTML = serializeGalleryTags(stripEditorGalleryEditControls(html));
  const root = template.content;

  mergeAdjacentInlines(root);
  liftSingleSpans(root);
  groupBlocks(root);
  removeInheritedDeclarations(root, new Map());
  mergeAdjacentInlines(root);
  root.normalize();

  return template.innerHTML;
}

function elementChildren(node: ParentNode) {
  return Array.from(node.children);
}

function hasOnlyStyleAttribute(element: Element) {
  return Array.from(element.attributes).every((attribute) => attribute.name === 'style');
}

function isOpaque(element: Element) {
  return opaqueTags.has(element.tagName.toLowerCase()) || element.classList.contains('capubbs-gallery');
}

function readDeclarations(element: Element, filter: (property: string) => boolean = () => true): Declarations {
  const declarations: Declarations = new Map();
  if (!(element instanceof HTMLElement)) return declarations;
  Array.from(element.style).forEach((property) => {
    if (!filter(property)) return;
    const value = element.style.getPropertyValue(property).trim();
    if (value && !element.style.getPropertyPriority(property)) declarations.set(property, value);
  });
  return declarations;
}

function sameDeclarations(left: Declarations, right: Declarations) {
  if (left.size !== right.size) return false;
  for (const [property, value] of left) if (right.get(property) !== value) return false;
  return true;
}

function isRelativeValue(value: string) {
  return /\d(?:em|ex|ch|%)\b|\d%|\b(?:smaller|larger|inherit|initial|unset|revert)\b/i.test(value);
}

function cleanupStyleAttribute(element: Element) {
  if (element.getAttribute('style')?.trim() === '' || (element instanceof HTMLElement && element.style.length === 0)) {
    element.removeAttribute('style');
  }
}

function unwrap(element: Element) {
  element.replaceWith(...Array.from(element.childNodes));
}

function attributeSignature(element: Element) {
  return Array.from(element.attributes)
    .map((attribute) => attribute.name === 'style'
      ? `style=${Array.from(readDeclarations(element)).map(([property, value]) => `${property}:${value}`).sort().join(';')}`
      : `${attribute.name}=${attribute.value}`)
    .sort()
    .join('\u0000');
}

function mergeAdjacentInlines(node: ParentNode) {
  elementChildren(node).forEach((child) => {
    if (!isOpaque(child)) mergeAdjacentInlines(child);
  });

  let current = node.firstChild;
  while (current) {
    const next = current.nextSibling;
    if (
      next
      && current instanceof Element
      && next instanceof Element
      && current.tagName === next.tagName
      && mergeableInlineTags.has(current.tagName.toLowerCase())
      && (hasOnlyStyleAttribute(current) || current.tagName.toLowerCase() === 'font')
      && attributeSignature(current) === attributeSignature(next)
    ) {
      current.append(...Array.from(next.childNodes));
      next.remove();
      mergeAdjacentInlines(current);
      continue;
    }
    current = next;
  }
}

function soleSpanChild(block: Element) {
  let span: Element | null = null;
  for (const child of Array.from(block.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      if ((child.textContent ?? '').trim()) return null;
      continue;
    }
    if (!(child instanceof Element) || span || child.tagName.toLowerCase() !== 'span' || !hasOnlyStyleAttribute(child)) return null;
    span = child;
  }
  return span;
}

function liftSingleSpans(node: ParentNode) {
  elementChildren(node).forEach((child) => {
    if (isOpaque(child)) return;
    liftSingleSpans(child);
    if (!groupableBlockTags.has(child.tagName.toLowerCase()) || !hasOnlyStyleAttribute(child)) return;
    if (!(child instanceof HTMLElement)) return;

    let span = soleSpanChild(child);
    while (span instanceof HTMLElement) {
      const spanDeclarations = readDeclarations(span, (property) => inheritedProperties.has(property) && !blockOnlyProperties.has(property));
      const blockDeclarations = readDeclarations(child);
      const spanFontSize = spanDeclarations.get('font-size') ?? '';
      const spanLineHeight = spanDeclarations.get('line-height') ?? '';
      // Moving font-size onto the block rescales the block's em/% values, so it is
      // only allowed when none would change: a relative block line-height must be
      // replaced by the span's own line-height at the same time.
      const blockRelativeOther = Array.from(blockDeclarations)
        .some(([property, value]) => property !== 'line-height' && isRelativeValue(value));
      const blockLineHeightRelative = isRelativeValue(blockDeclarations.get('line-height') ?? '');
      const fontSizeMovable = Boolean(spanFontSize) && !isRelativeValue(spanFontSize) && !blockRelativeOther
        && (!blockLineHeightRelative || Boolean(spanLineHeight));
      const movable = Array.from(spanDeclarations).filter(([property, value]) => {
        if (property === 'font-size') return fontSizeMovable;
        if (property === 'line-height' && isRelativeValue(value)) return fontSizeMovable || (!spanFontSize && !blockDeclarations.has('font-size'));
        return !isRelativeValue(value);
      });
      if (movable.length === 0) break;

      const liftedSpan = span;
      movable.forEach(([property, value]) => {
        child.style.setProperty(property, value);
        liftedSpan.style.removeProperty(property);
      });
      cleanupStyleAttribute(span);
      if (span.attributes.length > 0) break;
      unwrap(span);
      span = soleSpanChild(child);
    }
  });
}

function groupBlocks(node: ParentNode) {
  elementChildren(node).forEach((child) => {
    if (!isOpaque(child)) groupBlocks(child);
  });

  const children = Array.from(node.childNodes);
  let index = 0;
  while (index < children.length) {
    const first = children[index];
    const shared = groupKey(first);
    if (!shared) {
      index += 1;
      continue;
    }

    let end = index;
    let cursor = index + 1;
    while (cursor < children.length) {
      const candidate = children[cursor];
      if (candidate.nodeType === Node.TEXT_NODE && !(candidate.textContent ?? '').trim()) {
        cursor += 1;
        continue;
      }
      const candidateKey = groupKey(candidate);
      if (!candidateKey || !sameDeclarations(shared, candidateKey)) break;
      end = cursor;
      cursor += 1;
    }

    const blocks = children.slice(index, end + 1).filter((child): child is HTMLElement => child instanceof HTMLElement);
    if (blocks.length >= 2) {
      const wrapper = document.createElement('div');
      shared.forEach((value, property) => wrapper.style.setProperty(property, value));
      first.parentNode?.insertBefore(wrapper, first);
      children.slice(index, end + 1).forEach((child) => wrapper.append(child));
      blocks.forEach((block) => {
        shared.forEach((_, property) => block.style.removeProperty(property));
        cleanupStyleAttribute(block);
      });
    }
    index = end + 1;
  }
}

function groupKey(node: Node) {
  if (!(node instanceof HTMLElement) || !groupableBlockTags.has(node.tagName.toLowerCase()) || !hasOnlyStyleAttribute(node)) return null;
  const declarations = readDeclarations(node, (property) => inheritedProperties.has(property));
  return declarations.size > 0 ? declarations : null;
}

function removeInheritedDeclarations(node: ParentNode, inherited: Declarations) {
  elementChildren(node).forEach((child) => {
    if (isOpaque(child)) return;
    const tagName = child.tagName.toLowerCase();
    let next: Declarations;

    if (!hasOnlyStyleAttribute(child) && tagName !== 'font') {
      next = new Map();
    } else if (!neutralTags.has(tagName) && !tagOverrides[tagName]) {
      next = new Map();
    } else {
      next = new Map(inherited);
      (tagOverrides[tagName] ?? []).forEach((property) => next.delete(property));

      if (child instanceof HTMLElement && (tagName === 'span' || groupableBlockTags.has(tagName))) {
        readDeclarations(child, (property) => inheritedProperties.has(property)).forEach((value, property) => {
          if (!isRelativeValue(value) && next.get(property) === value) child.style.removeProperty(property);
        });
        cleanupStyleAttribute(child);
      }

      readDeclarations(child, (property) => inheritedProperties.has(property)).forEach((value, property) => {
        next.set(property, value);
      });
      Array.from(next.keys()).forEach((property) => {
        const value = next.get(property) ?? '';
        if (isRelativeValue(value)) next.delete(property);
      });
    }

    removeInheritedDeclarations(child, next);
    if (tagName === 'span' && child.attributes.length === 0) unwrap(child);
  });
}
