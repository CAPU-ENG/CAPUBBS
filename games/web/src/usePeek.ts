import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

const LONG_PRESS_MS = 300;
const MOVE_TOLERANCE = 12;
/** How far up an enlarged card has to be pulled before it is picked up. */
const LIFT_DISTANCE = 40;

export interface PeekOptions {
  /** Called on a short press that never became a peek or a drag. */
  onTap?: (id: string) => void;
  /** Starts a drag instead of a peek when the finger moves up first. */
  onDragStart?: (id: string) => void;
  onDragMove?: (dx: number, dy: number, event: PointerEvent) => void;
  onDragEnd?: (id: string, dx: number, dy: number) => void;
  draggable?: (id: string) => boolean;
}

interface Press {
  id: string;
  /** The card that was pressed; it receives the rest of the gesture. */
  element: HTMLElement;
  pointerId: number;
  startX: number;
  startY: number;
  timer: number;
  mode: 'pending' | 'peek' | 'drag';
}

/**
 * usePeek gives a row of cards one gesture vocabulary: tap to select,
 * long-press to enlarge, and — while enlarged — slide sideways to walk
 * through the neighbouring cards, or up off the row to pick the enlarged one
 * up and play it without letting go. The pressed element captures the pointer,
 * so the enlarged overlay never steals the gesture.
 */
export function usePeek(options: PeekOptions = {}) {
  const { onTap, onDragStart, onDragMove, onDragEnd, draggable } = options;
  const elements = useRef(new Map<string, HTMLElement>());
  const press = useRef<Press | null>(null);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  // On a desktop pointer, hovering takes the place of the long press.
  const [hoverId, setHoverId] = useState<string | null>(null);

  const register = useCallback((id: string, element: HTMLElement | null) => {
    if (element) elements.current.set(id, element);
    else elements.current.delete(id);
  }, []);

  // cardAt finds the card under the finger, preferring a direct hit and
  // otherwise the card whose edge is closest, so it works for a fanned row
  // and for a grid alike.
  const cardAt = useCallback((x: number, y: number) => {
    let nearest: { id: string; distance: number } | null = null;
    for (const [id, element] of elements.current) {
      const rect = element.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return id;
      const dx = Math.max(rect.left - x, 0, x - rect.right);
      const dy = Math.max(rect.top - y, 0, y - rect.bottom);
      const distance = Math.hypot(dx, dy);
      if (!nearest || distance < nearest.distance) nearest = { id, distance };
    }
    return nearest && nearest.distance < 160 ? nearest.id : null;
  }, []);

  // Once a card is enlarged or picked up, the page must not scroll under the
  // finger; touch-action cannot change mid-gesture, so cancel touchmove.
  useEffect(() => {
    const block = (event: TouchEvent) => {
      if (press.current && press.current.mode !== 'pending') event.preventDefault();
    };
    document.addEventListener('touchmove', block, { passive: false });
    return () => document.removeEventListener('touchmove', block);
  }, []);

  const clear = useCallback(() => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
    setPeekId(null);
    setDragId(null);
    setHoverId(null);
  }, []);

  // A pressed card can leave the table before the finger does, when the turn
  // moves on. Its release then never arrives, and a press left behind would
  // block every later one, so it ends together with its card.
  useEffect(() => {
    if (press.current && !press.current.element.isConnected) clear();
  });

  const onPointerDown = useCallback(
    (id: string) => (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      if (press.current) {
        // A first finger coming down means the earlier one is gone, even if its
        // release was never reported; further fingers are ignored.
        if (!event.isPrimary) return;
        clear();
      }
      setHoverId(null);
      const element = event.currentTarget;
      element.setPointerCapture?.(event.pointerId);
      const timer = window.setTimeout(() => {
        if (!press.current || press.current.mode !== 'pending') return;
        press.current.mode = 'peek';
        setPeekId(press.current.id);
      }, LONG_PRESS_MS);
      press.current = { id, element, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, timer, mode: 'pending' };
    },
    [clear],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const current = press.current;
      if (!current || current.pointerId !== event.pointerId) return;
      const dx = event.clientX - current.startX;
      const dy = event.clientY - current.startY;

      if (current.mode === 'peek') {
        // Walking sideways under a held finger swaps the enlarged card.
        event.preventDefault();
        const rect = elements.current.get(current.id)?.getBoundingClientRect();
        // Both conditions: a thumb sliding sideways drifts up, and a press near
        // the top edge leaves the card at once.
        const lifted = rect && dy < -LIFT_DISTANCE && event.clientY < rect.top + MOVE_TOLERANCE;
        if (lifted && onDragStart && (!draggable || draggable(current.id))) {
          // After walking along the row the card sits elsewhere than the first
          // press; measure from it, so that it follows the finger.
          current.startX = Math.min(rect.right, Math.max(rect.left, current.startX));
          current.mode = 'drag';
          setPeekId(null);
          setDragId(current.id);
          onDragStart(current.id);
          onDragMove?.(event.clientX - current.startX, dy, event.nativeEvent);
          return;
        }
        const id = cardAt(event.clientX, event.clientY);
        if (id) {
          current.id = id;
          setPeekId(id);
        }
        return;
      }
      if (current.mode === 'drag') {
        onDragMove?.(dx, dy, event.nativeEvent);
        event.preventDefault();
        return;
      }
      if (Math.hypot(dx, dy) < MOVE_TOLERANCE) return;

      // An upward flick picks the card up; anything else is a scroll.
      if (onDragStart && (!draggable || draggable(current.id)) && dy < -MOVE_TOLERANCE && Math.abs(dy) > Math.abs(dx)) {
        window.clearTimeout(current.timer);
        current.mode = 'drag';
        setDragId(current.id);
        onDragStart(current.id);
        onDragMove?.(dx, dy, event.nativeEvent);
        event.preventDefault();
        return;
      }
      window.clearTimeout(current.timer);
      press.current = null;
    },
    [cardAt, draggable, onDragMove, onDragStart],
  );

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const current = press.current;
      if (!current || current.pointerId !== event.pointerId) return;
      window.clearTimeout(current.timer);
      press.current = null;
      if (current.mode === 'drag') {
        onDragEnd?.(current.id, event.clientX - current.startX, event.clientY - current.startY);
      } else if (current.mode === 'pending') {
        onTap?.(current.id);
      }
      setPeekId(null);
      setDragId(null);
    },
    [onDragEnd, onTap],
  );

  const bind = useCallback(
    (id: string) => ({
      ref: (element: HTMLElement | null) => register(id, element),
      onPointerDown: onPointerDown(id),
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => {
        if (event.pointerType === 'mouse' && !press.current) setHoverId(id);
      },
      onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => {
        if (event.pointerType === 'mouse') setHoverId((current) => (current === id ? null : current));
      },
      onContextMenu: (event: { preventDefault: () => void }) => event.preventDefault(),
    }),
    [onPointerDown, onPointerMove, onPointerUp, register],
  );

  return { bind, peekId: dragId ? null : peekId ?? hoverId, dragId, clear };
}
