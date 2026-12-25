import { useEffect, useState } from "react";
import * as api from "../api.ts";
import { megabytes } from "../PluginSettings.tsx";

/** A plugin that fits this goal and isn't here: offered once, with what it does and its size. Nothing is added unasked. */
export function PluginSuggestion({ goalId, onAdded }: { goalId: string; onAdded: () => void }) {
  const [offers, setOffers] = useState<(api.PluginOffer & { adding: boolean })[]>([]);
  useEffect(() => {
    let gone = false;
    setOffers([]);
    // Not known: nothing is suggested, and the goal is as it is.
    api.suggestedPlugins(goalId).then((found) => gone || setOffers(found), () => undefined);
    return () => {
      gone = true;
    };
  }, [goalId]);
  const [offer] = offers;
  if (!offer) return null;
  return <SuggestionPanel key={offer.id} offer={offer} isAdding={offer.adding} onAdd={() => api.addPlugin(offer.id).then(onAdded)} onClose={(wasAdded) => {
    if (!wasAdded) void api.sayNotNow(`plugin ${offer.id} ${goalId}`).catch(() => undefined);
    setOffers(offers.slice(1));
  }} />;
}

export function SuggestionPanel({ offer, isAdding = false, onAdd, onClose }: { offer: api.PluginOffer; isAdding?: boolean; onAdd: () => Promise<unknown>; onClose: (wasAdded: boolean) => void }) {
  const [state, setState] = useState<"offered" | "adding" | "added">("offered");
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    setState("adding");
    setError(null);
    onAdd().then(() => setState("added"), (err: Error) => {
      setError(err.message);
      setState("offered");
    });
  };
  // It was being added when this page was left: asked for again, that is the same download.
  useEffect(() => {
    if (isAdding) add();
  }, []);
  return (
    <div className="panel next plugin-suggestion">
      <div>
        <h2 role="status">{state === "added" ? `The ${offer.title} plugin is added` : `The ${offer.title} plugin fits this goal`}</h2>
        <p className="muted">
          {state === "added" ? "It is off until you turn it on in Settings → Plugins. Then new lessons and the tutor can use it, and a lesson you have already can be built again to use it." : `${offer.about} It is ${megabytes(offer.size)} to download, and is off until you turn it on in Settings → Plugins.`}
        </p>
        {error && <p className="error-text" role="alert">{error}</p>}
      </div>
      {state === "added" ? (
        <button type="button" className="btn secondary" autoFocus onClick={() => onClose(true)}>Done</button>
      ) : (
        <div className="plugin-actions">
          <button type="button" className="btn ghost" disabled={state === "adding"} onClick={() => onClose(false)}>Not now</button>
          <button type="button" className="btn secondary" disabled={state === "adding"} aria-busy={state === "adding"} onClick={add}>{state === "adding" ? "Adding…" : `Add ${offer.title}`}</button>
        </div>
      )}
    </div>
  );
}
