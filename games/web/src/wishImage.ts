const WIDTH = 1080;
const PAD = 96;
const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const WISH_FONT = `600 56px ${FONT}`;
const WISH_LINE = 88;
const MIN_WISH_HEIGHT = 560;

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

/** Draws the received wish as a PNG. Avatars stay out: they come from another
 *  origin, and a canvas holding one can no longer be exported. */
export function drawWish(king: string, wish: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('图片生成失败');
  ctx.font = WISH_FONT;
  const lines = wrap(ctx, wish.replace(/\n{3,}/g, '\n\n'), WIDTH - PAD * 2);
  const wishHeight = Math.max(MIN_WISH_HEIGHT, lines.length * WISH_LINE);
  const top = 330;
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
  ctx.fillStyle = '#111411';
  ctx.font = `700 60px ${FONT}`;
  ctx.fillText(king, WIDTH / 2, 220, WIDTH - PAD * 2);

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
