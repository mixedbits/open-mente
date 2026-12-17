import { useEffect, useRef } from "react";
import { inDesktopApp } from "./FindBar.tsx";

/**
 * Saving a page that needs its scripts or a sign-in (OV5). The desktop app opens it in a window of its own, and the
 * button that saves it is in that window's title bar, out of the page's reach (`capture.rs` in the desktop shell).
 * In a browser there is no such window, and nothing is offered: the advice to paste the text stays.
 */

/** Where the page is to be saved: a goal or space there is, or a new space of this depth. */
export type SaveTo = { goal: string } | { depth: string };

export function SaveFromWindow({ to, url }: { to: SaveTo; url: string }) {
  if (!inDesktopApp()) return null;
  // The shell sees this request and opens its own window instead; nothing is loaded from this address.
  const open = () => window.open(`/save-from-window?${new URLSearchParams({ ...to, url: url.trim() })}`, "_blank");
  return (
    <p className="hint">
      Needs a sign-in, or doesn't save as it should?{" "}
      <button type="button" className="link" disabled={!url.trim()} onClick={open}>Open it in a window to save it</button>
    </p>
  );
}

/** What the desktop shell says once a page is saved: the goal or space that has it, and whether that is new. */
interface PageSaved {
  slug: string;
  isNew: boolean;
}

/** Calls back when a page was saved from a window, for whoever shows it. */
export function usePageSaved(onSaved: (saved: PageSaved) => void): void {
  const latest = useRef(onSaved);
  latest.current = onSaved;
  useEffect(() => {
    const listen = (e: Event) => latest.current((e as CustomEvent<PageSaved>).detail);
    window.addEventListener("openmente:page-saved", listen);
    return () => window.removeEventListener("openmente:page-saved", listen);
  }, []);
}
