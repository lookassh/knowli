import { useEffect, useRef, type RefObject } from "react";

/** `data-more`: pod dolną krawędzią przewijanej karty jest dalszy ciąg (zanikanie w module doku). */
export function useMoreBelow(deps: unknown[]): RefObject<HTMLDivElement | null> {
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;
    // Do 8 px to zapas kroju pod ostatnim wierszem, nie dalszy ciąg.
    const update = () => { content.toggleAttribute("data-more", content.scrollHeight - content.clientHeight - content.scrollTop > 8); };
    const observer = new ResizeObserver(update);
    for (const element of [content, ...content.children]) observer.observe(element);
    content.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      content.removeEventListener("scroll", update);
    };
  }, deps);
  return contentRef;
}
