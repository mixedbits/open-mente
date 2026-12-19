import { useEffect, useState } from "react";
import { InlineText } from "./MathText.tsx";
import * as api from "./api.ts";
import { ResourceTitle } from "./ResourceTitle.tsx";
import type { NamedWork } from "./suggested.ts";
import { withToken } from "./api/token.ts";
import { appLink } from "./links.ts";

/** What was found for a work, kept while the page is open: a reply shown again doesn't ask again. */
const looked = new Map<string, Promise<api.FoundArtwork | null>>();
/** Two lookups at a time: a lesson with several figures doesn't set off a burst of requests, or hold up the page's other calls. */
let running = 0;
const waiting: (() => void)[] = [];
async function inTurn<T>(job: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try {
    return await job();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
const lookUp = (w: NamedWork) => {
  const key = `${w.artist ?? ""}|${w.title}`.toLowerCase();
  if (!looked.has(key)) {
    // One that couldn't be asked about (offline, the sources unreachable) is asked about again next time.
    looked.set(key, inTurn(() => api.findArtwork(w.artist, w.title)).catch(() => (looked.delete(key), null)));
  }
  return looked.get(key)!;
};

/** What the link to the work's own page is called. */
const pageName = (a: api.FoundArtwork) => (a.source !== "commons" ? "Museum page" : /wikipedia\.org/.test(a.pageUrl ?? "") ? "Wikipedia" : "Wikimedia Commons");

/**
 * The works of art a tutor named in a reply (D89), each looked up by the app: its picture with
 * where it is from, or, when no source has it, a link that searches the web for it. The tutor
 * names the work; it never supplies the picture or an address.
 */
export function TutorArtworks({ works, figureFrom, onRequest = false }: { works: NamedWork[]; /** In a lesson: shown as numbered figures, the first with this number. */ figureFrom?: number; /** Looked up only when the learner asks: the reply was written beside a page anyone can have written (OV1). */ onRequest?: boolean }) {
  if (!works.length) return null;
  return (
    <div className={figureFrom ? "tutor-artworks lesson-figures" : "tutor-artworks"}>
      {works.map((w, i) => onRequest ? <AskedArtwork key={`${w.artist}|${w.title}`} work={w} /> : <TutorArtwork key={`${w.artist}|${w.title}`} work={w} {...(figureFrom ? { figure: figureFrom + i } : {})} />)}
    </div>
  );
}

/** A work with a button to look it up: until it is pressed, nothing of the reply goes to a site. */
function AskedArtwork({ work }: { work: NamedWork }) {
  const [asked, setAsked] = useState(false);
  if (asked) return <TutorArtwork work={work} />;
  const name = [work.artist, work.title].filter(Boolean).join(", ");
  return (
    <p className="tutor-artwork">
      <button type="button" className="link" title="Looks for it on Wikipedia and in museums' collections" onClick={() => setAsked(true)}>Show {name}</button>
    </p>
  );
}

function TutorArtwork({ work, figure }: { work: NamedWork; figure?: number }) {
  const [found, setFound] = useState<api.FoundArtwork | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    void lookUp(work).then((a) => current && setFound(a));
    return () => {
      current = false;
    };
  }, [work.artist, work.title]);
  const asked = [work.artist, work.title].filter(Boolean).join(", ");
  // The picture itself couldn't be loaded: the link to find it stands in.
  const [broken, setBroken] = useState(false);
  if (found === undefined) return <p className="hint tutor-artwork" role="status">Looking for {asked}…</p>;
  if (!found || broken) {
    return (
      <p className="tutor-artwork">
        {figure ? <strong>Figure {figure}. </strong> : null}
        <ResourceTitle title={asked} search />
        {work.caption ? <span className="hint"> <InlineText text={work.caption} /></span> : null}
      </p>
    );
  }
  return (
    <figure className="artwork tutor-artwork">
      <img src={withToken(found.image)} alt={[found.title, found.artist].filter(Boolean).join(", ")} loading="lazy" onError={() => setBroken(true)} />
      <figcaption>
        <span className="figure-title">
          {figure ? <strong className="figure-number">Figure {figure}. </strong> : null}
          {/* (A source that doesn't name the artist: the one the work was asked for by.) */}
          {/* (And a Wikipedia title's note of which work it is, "The Birth of Venus (Cabanel)", isn't part of the title.) */}
          {[found.artist ? found.title : found.title.replace(/\s*\([^()]*\)$/, ""), found.artist ?? work.artist, found.dateText].filter(Boolean).join(", ")}
        </span>
        {work.caption ? <span className="figure-text"><InlineText text={work.caption} /></span> : null}
        <span className="hint figure-source">
          {found.credit}
          {found.pageUrl ? <> · <a {...appLink} href={found.pageUrl} target="_blank" rel="noreferrer noopener">{pageName(found)}</a></> : null}
        </span>
      </figcaption>
    </figure>
  );
}
