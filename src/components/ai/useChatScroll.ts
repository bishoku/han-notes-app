import { useLayoutEffect, useRef, useState } from 'react';

export function useChatScroll(open: boolean) {
  const list = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const lastTop = useRef(0);
  const following = useRef(true);
  const [paused, setPaused] = useState(false);

  function pin(el: HTMLElement) {
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  }

  function resume() {
    following.current = true;
    setPaused(false);
    if (list.current) pin(list.current);
  }

  function onScroll() {
    const el = list.current;
    if (!el) return;
    const nearEnd = el.scrollHeight - el.clientHeight - el.scrollTop <= 24;
    // A queued scroll event from pin() can arrive after the next chunk
    // has increased scrollHeight. Only upward movement pauses following.
    const movedUp = el.scrollTop < lastTop.current;
    lastTop.current = el.scrollTop;
    if (!nearEnd && !movedUp) return;
    if (following.current !== nearEnd) {
      following.current = nearEnd;
      setPaused(!nearEnd);
    }
  }

  useLayoutEffect(() => {
    const el = list.current;
    if (!open || !el || !content.current) return;
    following.current = true;
    setPaused(false);
    // Observe actual layout changes, including late markdown renders and
    // composer resizes. Never scroll the workspace or an editor ancestor.
    const follow = () => {
      if (following.current) pin(el);
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(el);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [open]);

  return { list, content, paused, resume, onScroll };
}
