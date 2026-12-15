import { lazy, Suspense, useEffect, useState } from "react";
import * as api from "./api.ts";
import type { SavedGraph } from "./api/graphs.ts";
import { savedBody } from "./graphSaved.ts";

const GraphFigure = lazy(() => import("./GraphFigure.tsx"));

/**
 * Saved graphs on a worksheet (GC6): the goal's saved graphs can be put on it, above its problems, and taken off.
 * Each is drawn as a tutor's graph is, from what was typed (with its sliders at the values it was saved at).
 */
export function WorksheetGraphs({ worksheetId, slug }: { worksheetId: string; slug: string }) {
  const [on, setOn] = useState<SavedGraph[] | null>(null);
  const [saved, setSaved] = useState<SavedGraph[]>([]);
  const [picked, setPicked] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api
      .worksheetGraphs(worksheetId)
      .then((g) => live && setOn(g))
      .catch((e: Error) => live && setError(e.message));
    api
      .listGraphs(slug)
      .then((g) => live && setSaved(g))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [worksheetId, slug]);

  /** Put the graph picked on the worksheet. */
  async function add() {
    if (!picked) return;
    setError(null);
    try {
      setOn(await api.addWorksheetGraph(worksheetId, Number(picked)));
      setPicked("");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (on === null) return error ? <p className="alert error">{error}</p> : null;
  const offered = saved.filter((g) => !on.some((o) => o.id === g.id));
  if (on.length === 0 && offered.length === 0) return null;
  return (
    <div className="worksheet-graphs">
      {on.map((g) => (
        <div key={g.id} className="worksheet-graph">
          <Suspense fallback={<p className="hint">Drawing…</p>}>
            <GraphFigure block={savedBody(g)} />
          </Suspense>
          <button type="button" className="btn ghost small" onClick={() => void api.removeWorksheetGraph(worksheetId, g.id).then(setOn).catch((e: Error) => setError(e.message))}>
            Take off the worksheet
          </button>
        </div>
      ))}
      {offered.length > 0 && (
        <div className="actions">
          <select value={picked} aria-label="A saved graph to put on the worksheet" onChange={(e) => setPicked(e.target.value)}>
            <option value="">A saved graph…</option>
            {offered.map((g) => (
              <option key={g.id} value={g.id}>{g.title}</option>
            ))}
          </select>
          <button type="button" className="btn secondary small" disabled={!picked} onClick={() => void add()}>Put on the worksheet</button>
          <span className="hint">Shown above the problems. Graphs are saved from the Graph tab beside a lesson.</span>
        </div>
      )}
      {error && <p className="alert error">{error}</p>}
    </div>
  );
}
