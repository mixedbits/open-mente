import { useEffect, useState, type RefObject } from "react";
import { LuBookmark, LuBookmarkCheck, LuBookmarkX } from "react-icons/lu";
import { clearBookmark, putBookmark, type Bookmark } from "./api.ts";
import { fromOriginal, inReader, restoreReader } from "./bookmark.ts";
import type { CopyLetters } from "./originalPage.ts";
import type { OriginalControls } from "./OriginalPage.tsx";

interface Props {
  source: { id: number; url: string | null };
  mark: Bookmark | null;
  onChange: (mark: Bookmark | null) => void;
  copy: CopyLetters;
  article: RefObject<HTMLElement | null>;
  original: boolean;
  frame: OriginalControls | null;
  requested: boolean;
  requestId: number;
}

export function ReadingBookmark({ source, mark, onChange, copy, article, original, frame, requested, requestId }: Props) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [returned, setReturned] = useState(false);
  const ready = !original || !!frame;

  function go() {
    if (!mark || !article.current) return;
    if (original) {
      if (!frame) return;
      if (!mark.words) return setMessage("Open Reader to see this bookmark.");
      setMessage("Finding bookmark…");
      frame.go(mark, (seen) => setMessage(seen ? "At your bookmark." : "Bookmark not found on Original."));
    } else {
      setMessage(restoreReader(article.current, copy, mark));
    }
    setReturned(true);
  }

  // Only opening a view restores a position. Saving or moving the mark never scrolls.
  useEffect(() => {
    if (ready && !requested && mark) go();
  }, [original, ready]);

  useEffect(() => {
    if (requested) {
      setMessage("");
      setReturned(false);
    }
  }, [requestId, requested]);

  async function save(clear: boolean) {
    if (busy || !article.current) return;
    setBusy(true);
    try {
      if (clear) {
        await clearBookmark(source.id);
        onChange(null);
        setMessage("Bookmark cleared.");
      } else {
        const place = original ? await frame?.where() : null;
        const next = original ? place && fromOriginal(copy, place) : inReader(article.current, copy);
        if (!next) return setMessage("Couldn’t find words here. Try another line or open Reader.");
        const result = await putBookmark(source.id, source.url, next);
        onChange(result.bookmark);
        setMessage(mark ? "Bookmark moved." : "Bookmark saved.");
      }
      setReturned(false);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function top() {
    if (original) frame?.top();
    article.current?.closest(".reader")?.scrollIntoView({ block: "start" });
    setReturned(false);
    setMessage("");
  }

  return (
    <div className="reading-bookmark" role="group" aria-label="Reading bookmark">
      {message && <span role="status">{message}</span>}
      {returned && <button type="button" className="btn ghost small" onClick={top}>Go to the top</button>}
      {mark && <button type="button" className="btn ghost small" disabled={busy || !ready} onClick={go}><LuBookmarkCheck aria-hidden="true" />Go to bookmark</button>}
      <button type="button" className="btn secondary small" disabled={busy || !ready} onClick={() => void save(false)}><LuBookmark aria-hidden="true" />{mark ? "Move here" : "Bookmark"}</button>
      {mark && <button type="button" className="btn ghost small" aria-label="Clear bookmark" disabled={busy} onClick={() => void save(true)}><LuBookmarkX aria-hidden="true" />Clear</button>}
    </div>
  );
}
