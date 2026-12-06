import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../i18n";

/** One page of results, and where the next one is (none: the end). */
export interface ResultPage<T> {
  items: T[];
  more?: string;
}

export type FetchPage<T> = (query: string, more: string | undefined, signal: AbortSignal) => Promise<ResultPage<T>>;

/**
 * A search shown a page at a time: the first page on each query, the next ones on `loadMore` (what was already shown
 * is not shown twice). A next page that fails stops the automatic loading: `stalled` asks for a button instead.
 */
export function usePagedSearch<T extends { id: string }>(query: string, fetchPage: FetchPage<T>) {
  const [items, setItems] = useState<T[] | null>(null);
  const [more, setMore] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [loading, setLoading] = useState(false);
  const current = useRef<AbortController | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    current.current = ctrl;
    setItems(null);
    setMore(undefined);
    setFailed(false);
    setStalled(false);
    setLoading(true);
    fetchPage(query, undefined, ctrl.signal)
      .then(
        (page) => {
          setItems(page.items);
          setMore(page.more);
        },
        () => !ctrl.signal.aborted && setFailed(true),
      )
      .finally(() => !ctrl.signal.aborted && setLoading(false));
    return () => ctrl.abort();
  }, [query, fetchPage]);

  const loadMore = useCallback(() => {
    const ctrl = current.current;
    if (!more || loading || !ctrl) return;
    setLoading(true);
    setStalled(false);
    fetchPage(query, more, ctrl.signal)
      .then(
        (page) => {
          if (ctrl.signal.aborted) return;
          setItems((old) => {
            const seen = new Set((old ?? []).map((x) => x.id));
            return [...(old ?? []), ...page.items.filter((x) => !seen.has(x.id))];
          });
          setMore(page.more);
        },
        () => !ctrl.signal.aborted && setStalled(true),
      )
      .finally(() => !ctrl.signal.aborted && setLoading(false));
  }, [query, more, loading, fetchPage]);

  return { items, failed, hasMore: !!more, loading, stalled, loadMore };
}

/**
 * The end of a list that grows as it's scrolled: when it comes into view the next page loads. After a failed page,
 * a button to try again (no retrying by itself in a loop).
 */
export function MoreOnScroll({ paged }: { paged: Pick<ReturnType<typeof usePagedSearch>, "hasMore" | "loading" | "stalled" | "loadMore"> }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const { hasMore, loading, stalled, loadMore } = paged;

  useEffect(() => {
    const el = ref.current;
    if (!el || !hasMore || loading || stalled) return;
    // Watched again after each page: if the end is still in view, the page after loads too.
    const seen = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && loadMore(), { rootMargin: "0px 0px 400px 0px" });
    seen.observe(el);
    return () => seen.disconnect();
  }, [hasMore, loading, stalled, loadMore]);

  if (!hasMore) return null;
  return (
    <div ref={ref} className="flex min-h-12 items-center px-4 md:px-6">
      {stalled ? (
        <button type="button" onClick={loadMore} className="h-10 rounded-full bg-surface-3 px-5 text-[13px] font-medium">
          {t.genre.loadMore}
        </button>
      ) : (
        <p className="text-[14px] text-fg-3">{t.common.loading}</p>
      )}
    </div>
  );
}
