import { useEffect } from 'react';

/** Reveal covered content without moving the item's hover region or clipping its opposite edge. */
export function useDrawerItemReveal(activeTab, scrollRef, todoHandle, changesHandle, searchHandle) {
  useEffect(() => {
    if (!activeTab) return undefined;
    const scroller = scrollRef.current;
    const tabs = [todoHandle.current, changesHandle.current, searchHandle.current].filter(Boolean);
    const slidingElements = [scroller.closest('aside'), ...tabs];
    let point = null;
    let frame = 0;
    let hoveredItem = null;
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const resize = new ResizeObserver(schedule);
    resize.observe(scroller);

    function inset(item, left = 0, right = 0) {
      if (!item) return;
      const start = `${left}px`;
      const end = `${right}px`;
      if (item.style.getPropertyValue('--drawer-item-left') !== start) item.style.setProperty('--drawer-item-left', start);
      if (item.style.getPropertyValue('--drawer-item-right') !== end) item.style.setProperty('--drawer-item-right', end);
    }

    function update() {
      frame = 0;
      const target = point && document.elementFromPoint(point.x, point.y);
      // A tab covers the row's hit area; keep its reveal while crossing onto the tab.
      const hit = target?.closest('[data-drawer-item]')
        ?? (tabs.some((tab) => tab.contains(target)) ? hoveredItem : null);
      const item = hit && scroller.contains(hit) ? hit : null;
      if (item !== hoveredItem) {
        inset(hoveredItem);
        if (hoveredItem) resize.unobserve(hoveredItem);
        if (item) resize.observe(item);
        hoveredItem = item;
      }
      if (item) {
        const row = item.getBoundingClientRect();
        const clip = scroller.getBoundingClientRect();
        let left = 0;
        let right = 0;
        for (const tab of tabs) {
          const rect = tab.getBoundingClientRect();
          const overlaps = Math.max(row.left, clip.left) < rect.right
            && Math.min(row.right, clip.right) > rect.left
            && Math.max(row.top, clip.top) < rect.bottom
            && Math.min(row.bottom, clip.bottom) > rect.top;
          if (!overlaps) continue;
          const atLeft = rect.left + rect.width / 2 < row.left + row.width / 2;
          if (atLeft && point.x <= row.left + row.width / 3) left = Math.max(left, rect.right - row.left);
          if (!atLeft && point.x >= row.right - row.width / 3) right = Math.max(right, row.right - rect.left);
        }
        inset(item, left, right);
      }
      // Tab and panel transforms do not trigger ResizeObserver.
      if (slidingElements.some((element) => element.getAnimations().some((animation) => animation.playState === 'running'))) schedule();
    }

    const leave = () => { point = null; schedule(); };
    const move = (event) => {
      if (event.pointerType !== 'mouse') { leave(); return; }
      point = { x: event.clientX, y: event.clientY };
      schedule();
    };
    const mutations = new MutationObserver(schedule);
    mutations.observe(scroller, { subtree: true, childList: true, characterData: true, attributes: true });
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('blur', leave);
    document.documentElement.addEventListener('pointerleave', leave);
    scroller.addEventListener('scroll', schedule, { passive: true });
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('blur', leave);
      document.documentElement.removeEventListener('pointerleave', leave);
      scroller.removeEventListener('scroll', schedule);
      inset(hoveredItem);
    };
  }, [activeTab, scrollRef, todoHandle, changesHandle, searchHandle]);
}
