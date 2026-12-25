/**
 * Keep the focused field visible inside a sheet's scroll container when the
 * mobile keyboard opens.
 *
 * Sheet shells are `fixed inset-y-0` (layout viewport), which does not
 * shrink for the on-screen keyboard on iOS/Android — the field ends up
 * under the keyboard and nothing scrolls it into view. This helper is
 * wired via `onFocusCapture` on the sheet scroll container (marked with
 * `data-sheet-scroll`), so it covers every input, textarea and select
 * inside a sheet, including raw elements that bypass the Field components.
 *
 * Scrolling is deferred until the keyboard/visual viewport settles
 * (animation ~300ms), then only corrects if the field is actually outside
 * the visible region. The container is scrolled directly — never
 * `scrollIntoView()` — to avoid fighting Radix's body scroll-lock.
 */
export function sheetFocusCapture(container: HTMLElement, eventTarget: EventTarget | null): void {
  if (!(eventTarget instanceof HTMLElement)) return;
  const target = eventTarget;
  const editable =
    target.matches("input, textarea, select") || target.isContentEditable;
  if (!editable) return;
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

  // Keyboard slide-up fires several visualViewport resizes; retry until it
  // settles, then stop listening.
  const timers: number[] = [];
  let cleanup = () => {};
  const stop = () => {
    timers.forEach((t) => window.clearTimeout(t));
    cleanup();
  };
  const viewport = window.visualViewport;
  if (viewport) {
    let settleTimer = 0;
    const onResize = () => {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        ensureVisible();
        stop();
      }, 120);
    };
    viewport.addEventListener("resize", onResize);
    cleanup = () => {
      viewport.removeEventListener("resize", onResize);
      window.clearTimeout(settleTimer);
    };
  }
  timers.push(window.setTimeout(ensureVisible, 80));
  timers.push(window.setTimeout(ensureVisible, 320));
  timers.push(window.setTimeout(stop, 900));
}
