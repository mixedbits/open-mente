import { useEffect, useState } from "react";
import * as api from "./api.ts";
import type { GraphPlace, SavedGraph } from "./api/graphs.ts";
import { placeSaid } from "./graphSaved.ts";
import type { Slider } from "./graphSliders.ts";
import type { Range } from "./graphSample.ts";

/** What is being graphed, to keep. */
export interface GraphNow {
  text: string;
  range: Range;
  sliders: Record<string, Slider>;
}

/** The places a graph can be kept, as offered (a lesson only from a lesson). */
function placesFor(sessionId: string | null): { place: GraphPlace; name: string }[] {
  const places: { place: GraphPlace; name: string }[] = [];
  if (sessionId) places.push({ place: "lesson", name: "This lesson" });
  places.push({ place: "notebook", name: "The goal's notebook" }, { place: "goal", name: "The goal" });
  return places;
}

/** The form to keep the graph: a title, and where. */
function SaveForm({ slug, sessionId, now, onSaved, onCancel }: { slug: string; sessionId: string | null; now: GraphNow; onSaved: () => void; onCancel: () => void }) {
  const places = placesFor(sessionId);
  const [title, setTitle] = useState("");
  const [place, setPlace] = useState<GraphPlace>(places[0]!.place);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.saveGraph(slug, { place, ...(place === "lesson" && sessionId ? { sessionId } : {}), ...(title.trim() ? { title: title.trim() } : {}), text: now.text, range: now.range, sliders: now.sliders });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="graph-save" onSubmit={(e) => (e.preventDefault(), void save())}>
      <input type="text" value={title} maxLength={120} placeholder="A title (or its last line)" aria-label="Title of the graph" onChange={(e) => setTitle(e.target.value)} />
      <select value={place} aria-label="Keep it with" onChange={(e) => setPlace(e.target.value as GraphPlace)}>
        {places.map((p) => (
          <option key={p.place} value={p.place}>{p.name}</option>
        ))}
      </select>
      <button type="submit" className="btn small" disabled={busy || !now.text.trim()}>{busy ? "Saving…" : "Save"}</button>
      <button type="button" className="btn ghost small" onClick={onCancel}>Cancel</button>
      {error && <p className="error-text">{error}</p>}
    </form>
  );
}

/**
 * Keeping graphs (GC6): **Save graph** keeps what is typed, its range and its sliders with this lesson, the goal's
 * notebook or the goal; the goal's saved graphs are listed under it, to open again or delete. Nothing is sent to a model.
 */
export function GraphKeep({ slug, sessionId, now, onOpen }: { slug: string; sessionId: string | null; now: GraphNow; onOpen: (g: SavedGraph) => void }) {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [graphs, setGraphs] = useState<SavedGraph[] | null>(null);
  const [listed, setListed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api
      .listGraphs(slug)
      .then((g) => live && setGraphs(g))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [slug, listed]);

  return (
    <div className="graph-keep">
      <div className="worked-tools">
        <button type="button" className="btn secondary small" aria-expanded={saving} onClick={() => {
          setSaved(null);
          setSaving(!saving);
        }}>Save graph</button>
        {saved ? <span className="hint" role="status">{saved}</span> : <span className="hint">Keep it to open again, put on a worksheet, or ask about later.</span>}
      </div>
      {saving && (
        <SaveForm
          slug={slug}
          sessionId={sessionId}
          now={now}
          onSaved={() => {
            setSaving(false);
            setSaved("Saved.");
            setListed((n) => n + 1);
          }}
          onCancel={() => setSaving(false)}
        />
      )}
      {graphs && graphs.length > 0 && (
        <details className="graph-saved">
          <summary>Saved graphs ({graphs.length})</summary>
          <ul role="list" aria-label="Saved graphs">
            {graphs.map((g) => (
              <li key={g.id}>
                <button type="button" className="link" onClick={() => onOpen(g)}>{g.title}</button>
                <span className="hint"> {placeSaid(g, sessionId)}</span>
                <button type="button" className="icon-btn small" aria-label={`Delete ${g.title}`} title="Delete" onClick={() => void api.deleteGraph(g.id).then(() => setListed((n) => n + 1)).catch((e: Error) => setError(e.message))}>×</button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}
