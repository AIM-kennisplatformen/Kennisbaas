import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/** One drawer owner's ephemeral reading position; never a seen/read receipt. */
export function useChangesReading({ cache, scrollRef, listRef, readerRef, result }) {
  const [reading, setReading] = useState(() => ({
    mode: cache.reading?.mode === 'latest' || !cache.reading ? 'latest' : 'restored',
    pending: cache.reading?.pending ?? false,
  }));
  const [expanded, setExpanded] = useState(() => cache.expanded ?? new Set());
  const readingRef = useRef(reading);
  const ignoredScrollTop = useRef(null);
  const publish = useCallback((next) => {
    readingRef.current = next;
    cache.reading = next;
    setReading(next);
  }, [cache]);

  const capture = useCallback(() => {
    const container = scrollRef.current;
    const rows = listRef.current?.children;
    if (!container || !rows?.length) return;
    const top = container.getBoundingClientRect().top;
    // Rows are in physical DOM order: find the visible group without measuring
    // every loaded history row on each scroll event.
    let low = 0;
    let high = rows.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (rows[middle].getBoundingClientRect().bottom <= top) low = middle + 1;
      else high = middle;
    }
    cache.anchors = [low, low + 1, low - 1, low + 2, low - 2]
      .filter((index) => index >= 0 && index < rows.length)
      .map((index) => ({ id: rows[index].dataset.changeGroupId, offset: rows[index].getBoundingClientRect().top - top }));
    cache.scrollTop = container.scrollTop;
  }, [cache, listRef, scrollRef]);

  const restore = useCallback(() => {
    const container = scrollRef.current;
    if (!container || !listRef.current) return;
    let nextTop = 0;
    if (readingRef.current.mode !== 'latest') {
      let surviving;
      for (const anchor of cache.anchors ?? []) {
        const row = listRef.current.children.namedItem(anchor.id);
        if (row) { surviving = { anchor, row }; break; }
      }
      if (surviving) {
        const { row, anchor } = surviving;
        const bounds = row.getBoundingClientRect();
        const offset = Math.max(1 - bounds.height, Math.min(anchor.offset, container.clientHeight - 40));
        nextTop = container.scrollTop + bounds.top - container.getBoundingClientRect().top - offset;
      } else nextTop = cache.scrollTop ?? 0;
    }
    nextTop = Math.max(0, Math.min(nextTop, container.scrollHeight - container.clientHeight));
    if (Math.abs(container.scrollTop - nextTop) > 0.5) {
      ignoredScrollTop.current = nextTop;
      container.scrollTop = nextTop;
    }
    capture();
  }, [cache, capture, listRef, scrollRef]);

  useLayoutEffect(() => {
    cache.reading = readingRef.current;
    cache.expanded = expanded;
    if (result?.status === 'ready') {
      cache.result = result;
      restore();
    }
  }, [cache, expanded, result, restore, reading]);

  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (!container) return undefined;
    const scroll = () => {
      const ignored = ignoredScrollTop.current;
      ignoredScrollTop.current = null;
      if (ignored === null || Math.abs(container.scrollTop - ignored) > 1) {
        const next = container.scrollTop <= 1 ? { mode: 'latest', pending: false }
          : { ...readingRef.current, mode: 'older' };
        if (next.mode !== readingRef.current.mode || next.pending !== readingRef.current.pending) publish(next);
      }
      capture();
    };
    container.addEventListener('scroll', scroll, { passive: true });
    const resize = new ResizeObserver(restore);
    resize.observe(container);
    if (listRef.current) resize.observe(listRef.current);
    readerRef.current = { capture, restore };
    return () => {
      container.removeEventListener('scroll', scroll);
      resize.disconnect();
      readerRef.current = null;
    };
  }, [capture, listRef, publish, readerRef, restore, result?.status, scrollRef]);

  const toggleExpanded = useCallback((id) => {
    capture();
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id); else next.add(id);
      cache.expanded = next;
      return next;
    });
  }, [cache, capture]);
  const contentArrived = useCallback(() => {
    if (readingRef.current.mode !== 'latest' && !readingRef.current.pending) publish({ ...readingRef.current, pending: true });
  }, [publish]);
  const returnLatest = useCallback(() => {
    cache.anchors = [];
    cache.scrollTop = 0;
    publish({ mode: 'latest', pending: false });
    if (scrollRef.current) {
      ignoredScrollTop.current = 0;
      scrollRef.current.scrollTop = 0;
    }
  }, [cache, publish, scrollRef]);
  const clear = useCallback(() => {
    cache.result = null;
    cache.anchors = [];
    cache.expanded = new Set();
    cache.scrollTop = 0;
    setExpanded(cache.expanded);
    publish({ mode: 'latest', pending: false });
  }, [cache, publish]);

  return { ...reading, expanded, capture, toggleExpanded, contentArrived, returnLatest, clear };
}
