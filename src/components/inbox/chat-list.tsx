"use client";
import { useLayoutEffect, useRef } from "react";

/**
 * The conversation list is ordered by the last message, so sending (or receiving) one moves that chat to the top and every refresh reorders the list.
 * Left alone, the browser follows the moved chat and drags the scroll position to the top. This keeps the reader where they were: it remembers the
 * first chat in view (other than the open one, which is the one that moves) and, after each render, puts that chat back at the same height.
 * The moved chat still goes to the top of the list; only the scroll position stays.
 */
export function ChatList({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLUListElement>(null);
  const anchor = useRef<{ id: string; top: number } | null>(null);

  const measure = () => {
    const ul = ref.current;
    if (!ul) return;
    const box = ul.getBoundingClientRect();
    for (const li of ul.querySelectorAll<HTMLElement>("li[data-chat-id]")) {
      if (li.querySelector('[aria-current="page"]')) continue;
      const r = li.getBoundingClientRect();
      if (r.bottom > box.top + 1) { anchor.current = { id: li.dataset.chatId ?? "", top: r.top - box.top }; return; }
    }
    anchor.current = null;
  };

  // after every render of the list (a refresh brings new children): put the remembered chat back where it was, then remember again
  useLayoutEffect(() => {
    const ul = ref.current;
    const a = anchor.current;
    if (ul && a) {
      const li = ul.querySelector<HTMLElement>(`li[data-chat-id="${CSS.escape(a.id)}"]`);
      if (li) {
        const now = li.getBoundingClientRect().top - ul.getBoundingClientRect().top;
        if (Math.abs(now - a.top) > 1) ul.scrollTop += now - a.top;
      }
    }
    measure();
  });

  // [overflow-anchor:none]: the browser's own anchoring would follow the chat that moved to the top
  return <ul ref={ref} onScroll={measure} className={`${className ?? ""} [overflow-anchor:none]`}>{children}</ul>;
}
