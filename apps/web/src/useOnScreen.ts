import { useEffect, useState, type RefObject } from "react";

/** Whether this page can watch sizes and what is on screen: not when it is drawn outside a browser (tests). */
export const watches = () => typeof ResizeObserver === "function" && typeof IntersectionObserver === "function";

/** Whether an element is on screen, or within a screen of it; always, where the page can't tell (FE4). */
export function useOnScreen(element: RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(() => !watches());
  useEffect(() => {
    const el = element.current;
    if (!el || !watches()) return;
    const watch = new IntersectionObserver((entries) => setSeen(entries.some((e) => e.isIntersecting)), { rootMargin: "100% 0px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return seen;
}
