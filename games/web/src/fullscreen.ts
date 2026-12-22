import { useEffect } from 'react';

/**
 * Takes a phone full screen on the first tap in a room; browsers allow it only
 * from a tap. Someone who leaves full screen is not forced back. iPhones have
 * no full screen for pages, so nothing happens there.
 */
export function useFullscreen() {
  useEffect(() => {
    const root = document.documentElement;
    if (!root.requestFullscreen || !window.matchMedia('(pointer: coarse)').matches) return;
    let entered = false;
    const enter = () => {
      document.removeEventListener('pointerup', enter, true);
      if (document.fullscreenElement) return;
      root.requestFullscreen({ navigationUI: 'hide' }).then(() => (entered = true)).catch(() => undefined);
    };
    document.addEventListener('pointerup', enter, true);
    return () => {
      document.removeEventListener('pointerup', enter, true);
      if (entered && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);
}
