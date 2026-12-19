import { Button } from "./Button";

/**
 * Footer for an offset-paged list: how much is loaded, and one explicit way
 * to fetch the next page. No scroll listeners, so it behaves the same on a
 * phone and on a desktop.
 */
export function LoadMore({
  shown,
  total,
  hasNext,
  loading,
  onLoadMore,
}: {
  shown: number;
  total: number;
  hasNext: boolean;
  loading: boolean;
  onLoadMore: () => void;
}) {
  if (total === 0) return null;
  return (
    <div className="flex flex-col items-center gap-2 pt-1">
      {hasNext ? (
        <>
          <p className="text-[12px] text-ink-muted">
            Showing {shown} of {total}
          </p>
          <Button
            variant="secondary"
            className="w-full"
            loading={loading}
            onClick={onLoadMore}
          >
            Load more
          </Button>
        </>
      ) : (
        <p className="text-[12px] text-ink-muted">Showing all {total}</p>
      )}
    </div>
  );
}
