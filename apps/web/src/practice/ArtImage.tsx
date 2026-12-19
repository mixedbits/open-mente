import type * as api from "../api.ts";
import type { PracticeItem } from "../api.ts";
import { withToken } from "../api/token.ts";
import { appLink } from "../links.ts";

/** "Water Lilies — Claude Monet, 1906, Oil on canvas" */
export const label = (a: api.ArtworkLabel) => [`${a.title}${a.artist ? ` — ${a.artist}` : ""}`, a.dateText, a.medium].filter(Boolean).join(", ");

/** The artwork, with its label only when the question isn't asking who made it. */
export function ArtImage({ item }: { item: PracticeItem }) {
  if (!item.image) return null;
  const shown = item.artwork;
  return (
    <figure className="artwork">
      <img src={withToken(item.image)} alt={shown ? label(shown) : "The artwork for this question"} loading="lazy" />
      <figcaption>
        {shown ? <span>{label(shown)}</span> : item.medium ? <span>{item.medium}</span> : null}
        <span className="hint">
          {item.credit}
          {shown?.pageUrl ? <> · <a {...appLink} href={shown.pageUrl} target="_blank" rel="noreferrer">Museum page</a></> : null}
        </span>
      </figcaption>
    </figure>
  );
}
