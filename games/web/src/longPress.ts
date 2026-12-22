const EDITABLE = 'input, textarea, .toast';
/** Cards handled purely by pointer events, on surfaces that never scroll. */
const HELD_CARDS = '.fan-card, .table-card';

/**
 * Holding a finger on a card enlarges it, so the browser's own long-press
 * menu (save image, scan code, select text) must never open.
 */
export function blockLongPressMenu() {
  const within = (target: EventTarget | null, selector: string) => target instanceof Element && target.closest(selector) !== null;
  document.addEventListener('contextmenu', (event) => {
    if (!within(event.target, EDITABLE)) event.preventDefault();
  });
  document.addEventListener(
    'touchstart',
    (event) => {
      if (event.cancelable && within(event.target, HELD_CARDS)) event.preventDefault();
    },
    { passive: false },
  );
}
