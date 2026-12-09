import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DependencyList,
} from "react";

export interface UseAsyncOptions {
  /** Skip the request entirely (e.g. a route param is still empty). */
  enabled?: boolean;
  /** Re-run the request on an interval, in milliseconds. */
  refetchInterval?: number;
}

export interface UseAsyncResult<T> {
  data: T | null;
  error: unknown;
  isLoading: boolean;
  /** Re-run the request now (e.g. after submitting a payment claim). */
  refetch: () => Promise<void>;
}

/**
 * Minimal data hook for public (unauthenticated) screens. The workspace uses
 * TanStack Query; the storefront and Digital Parchi use this so React Query
 * stays out of their bundle budget.
 */
export function useAsync<T>(
  fn: () => Promise<T>,
  deps: DependencyList,
  options: UseAsyncOptions = {},
): UseAsyncResult<T> {
  const { enabled = true, refetchInterval } = options;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [isLoading, setIsLoading] = useState(enabled);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const runRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!enabled) {
      setIsLoading(false);
      return;
    }

    let alive = true;
    const run = async () => {
      setIsLoading(true);
      try {
        const result = await fnRef.current();
        if (!alive) return;
        setData(result);
        setError(null);
      } catch (err) {
        if (!alive) return;
        setError(err);
      } finally {
        if (alive) setIsLoading(false);
      }
    };
    runRef.current = run;

    void run();
    let timer: ReturnType<typeof setInterval> | undefined;
    if (refetchInterval && refetchInterval > 0) {
      timer = setInterval(() => void run(), refetchInterval);
    }

    return () => {
      alive = false;
      runRef.current = async () => {};
      if (timer !== undefined) clearInterval(timer);
    };
    // deps are caller-owned; spreading keeps the hook generic.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled, refetchInterval]);

  const refetch = useCallback(() => runRef.current(), []);

  return { data, error, isLoading, refetch };
}
