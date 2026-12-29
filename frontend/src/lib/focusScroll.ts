/**
 * Keep the focused field visible when the mobile keyboard opens.
 *
 * Sheet shells are fixed overlays, and the main app page is a document; on
 * iOS/Android the visual viewport can shrink for the on-screen keyboard
 * without the layout viewport changing. This helper is wired via
 * `onFocusCapture` on sheet scroll containers (marked with
 * `data-sheet-scroll`) and globally for ordinary pages, so every input,
 * textarea and select stays reachable.
 *
 * Scrolling is deferred until the keyboard/visual viewport settles
 * (animation ~300ms), then only corrects if the field is actually outside
 * the visible region. Sheet containers are scrolled directly — never
 * `scrollIntoView()` — to avoid fighting Radix's body scroll-lock.
 */

function isEditable(target: EventTarget | null): target is HTMLElement {
  return (
    target instanceof HTMLElement &&
    (target.matches("input, textarea, select") || target.isContentEditable)
  );
}

function whenViewportSettles(run: () => void): void {
  const timers: number[] = [];
  let cleanup = () => {};
  const stop = () => {
    timers.forEach((timer) => window.clearTimeout(timer));
    cleanup();
  };
  const viewport = window.visualViewport;
  if (viewport) {
    let settleTimer = 0;
    const onResize = () => {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        run();
        stop();
      }, 120);
    };
    viewport.addEventListener("resize", onResize);
    cleanup = () => {
      viewport.removeEventListener("resize", onResize);
      window.clearTimeout(settleTimer);
    };
  }
  timers.push(window.setTimeout(run, 80));
  timers.push(window.setTimeout(run, 320));
  timers.push(window.setTimeout(stop, 900));
}

export function sheetFocusCapture(container: HTMLElement, eventTarget: EventTarget | null): void {
  if (!isEditable(eventTarget)) return;
  const target = eventTarget;
  // Nested sheets: only the innermost marked container handles its field.
  if (target.closest("[data-sheet-scroll]") !== container) return;

  const ensureVisible = () => {
    if (document.activeElement !== target || !container.isConnected) return;
    const rect = target.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const viewport = window.visualViewport;
    const visibleTop = viewport ? viewport.offsetTop : 0;
    const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    const topBound = Math.max(containerRect.top, visibleTop);
    const bottomBound = Math.min(containerRect.bottom, visibleBottom);
    const margin = 16;
    if (rect.bottom > bottomBound - 4) {
      container.scrollTop += rect.bottom - bottomBound + margin;
    } else if (rect.top < topBound + 4) {
      container.scrollTop += rect.top - topBound - margin;
    }
  };

  whenViewportSettles(ensureVisible);
}

/**
 * Same idea for ordinary pages (Shop settings, forms, etc.). If the focused
 * field belongs to a sheet, that sheet's scroll handler takes over.
 */
export function pageFocusCapture(eventTarget: EventTarget | null): void {
  if (!isEditable(eventTarget)) return;
  const target = eventTarget;
  if (target.closest("[data-sheet-scroll], [role='dialog']")) return;

  const ensureVisible = () => {
    if (document.activeElement !== target) return;
    const rect = target.getBoundingClientRect();
    const viewport = window.visualViewport;
    const visibleTop = viewport ? viewport.offsetTop : 0;
    const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    const margin = 16;
    if (rect.bottom > visibleBottom - 4) {
      window.scrollBy({ top: rect.bottom - visibleBottom + margin });
    } else if (rect.top < visibleTop + 4) {
      window.scrollBy({ top: rect.top - visibleTop - margin });
    }
  };

  whenViewportSettles(ensureVisible);
}

/** Install the document-level focus helper once for every page in the app. */
export function installPageFocusScroll(): void {
  if (typeof document === "undefined") return;
  document.addEventListener("focusin", (event) => {
    pageFocusCapture(event.target);
  });
}
