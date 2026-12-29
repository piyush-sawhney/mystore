import { useEffect, useState } from "react";

export interface KeyboardViewportFrame {
  height: number;
  offsetTop: number;
}

/**
 * Tracks the visible viewport while the on-screen keyboard is open.
 *
 * Fixed overlays are laid out against the layout viewport, which does not
 * shrink for the keyboard on iOS (and some Android browsers). While the
 * visual viewport is noticeably shorter, sheets use this frame so their
 * scroll container matches what the merchant can actually see.
 */
export function useKeyboardViewport(threshold = 80): KeyboardViewportFrame | null {
  const [frame, setFrame] = useState<KeyboardViewportFrame | null>(null);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const shrunk = window.innerHeight - viewport.height > threshold;
      if (!shrunk) {
        setFrame(null);
        return;
      }
      setFrame({ height: viewport.height, offsetTop: viewport.offsetTop });
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [threshold]);

  return frame;
}
