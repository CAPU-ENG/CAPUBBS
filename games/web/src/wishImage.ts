const WIDTH = 1080;
const PAD = 96;
const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const WISH_FONT = `600 56px ${FONT}`;
const WISH_LINE = 88;
const MIN_WISH_HEIGHT = 560;
const FACE = 200;
const FACE_Y = 300;
/** A slow avatar must not keep the wish from its reader. */
const FACE_LIMIT = 3000;

/** Loads an avatar so that a canvas may hold it, which takes the CORS headers
 *  the CDN sends. Resolves to null when there is none to show. */
export function loadFace(src: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    const timer = window.setTimeout(() => resolve(null), FACE_LIMIT);
    const done = (face: HTMLImageElement | null) => {
      window.clearTimeout(timer);
      resolve(face);
    };
    image.crossOrigin = 'anonymous';
    image.onload = () => done(image.naturalWidth && image.naturalHeight ? image : null);
    image.onerror = () => done(null);
    image.src = src;
  });
}

/** A round avatar cropped to its middle, or the first character of the ID. */
function drawFace(ctx: CanvasRenderingContext2D, face: HTMLImageElement | null, name: string) {
  const x = WIDTH / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, FACE_Y, FACE / 2, 0, Math.PI * 2);
  ctx.fillStyle = '#e4efe8';
  ctx.fill();
  if (face) {
    ctx.clip();
    const side = Math.min(face.naturalWidth, face.naturalHeight);
    ctx.drawImage(
      face,
      (face.naturalWidth - side) / 2, (face.naturalHeight - side) / 2, side, side,
      x - FACE / 2, FACE_Y - FACE / 2, FACE, FACE,
    );
  } else {
    ctx.fillStyle = '#1b5a3f';
    ctx.font = `700 88px ${FONT}`;
    ctx.fillText(name.slice(0, 1), x, FACE_Y);
  }
  ctx.restore();
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const char of paragraph) {
      if (line && ctx.measureText(line + char).width > width) {
        lines.push(line);
        line = char;
      } else {
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Draws the received wish, headed by the king's avatar and ID. */
export function drawWish(king: string, wish: string, face: HTMLImageElement | null): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('图片生成失败');
  ctx.font = WISH_FONT;
  const lines = wrap(ctx, wish.replace(/\n{3,}/g, '\n\n'), WIDTH - PAD * 2);
  const wishHeight = Math.max(MIN_WISH_HEIGHT, lines.length * WISH_LINE);
  const top = 560;
  canvas.width = WIDTH;
  canvas.height = top + wishHeight + 130;

  ctx.fillStyle = '#fffefa';
  ctx.fillRect(0, 0, WIDTH, canvas.height);
  ctx.strokeStyle = '#c08a1e';
  ctx.lineWidth = 4;
  ctx.strokeRect(40, 40, WIDTH - 80, canvas.height - 80);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#c08a1e';
  ctx.font = `700 36px ${FONT}`;
  ctx.fillText('国王', WIDTH / 2, 140);
  drawFace(ctx, face, king);
  ctx.fillStyle = '#111411';
  ctx.font = `700 60px ${FONT}`;
  ctx.fillText(king, WIDTH / 2, 470, WIDTH - PAD * 2);

  ctx.font = WISH_FONT;
  ctx.fillStyle = '#20231f';
  const first = top + (wishHeight - lines.length * WISH_LINE) / 2 + WISH_LINE / 2;
  lines.forEach((line, i) => ctx.fillText(line, WIDTH / 2, first + i * WISH_LINE));
  return canvas;
}

/** iPhones and in-app browsers save pictures to the album only from a held image. */
export const SAVE_BY_HOLDING =
  /MicroMessenger|QQ\/|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function downloadCanvas(canvas: HTMLCanvasElement, name: string) {
  return new Promise<void>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('图片生成失败'));
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      resolve();
    }, 'image/png');
  });
}
