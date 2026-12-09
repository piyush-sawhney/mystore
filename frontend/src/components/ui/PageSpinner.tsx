/** Centered brand spinner for full-page route loading. */
export function PageSpinner() {
  return (
    <div className="grid min-h-dvh place-items-center bg-canvas" role="status" aria-label="Loading">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-strong border-t-brand-600" />
    </div>
  );
}
