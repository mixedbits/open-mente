import { useEffect, useState } from "react";
import * as api from "../api.ts";
import { isNotNow, sayNotNow } from "../app/dismissals.ts";
import { megabytes } from "../PluginSettings.tsx";

/** A plugin that fits this goal and isn't here: offered once, with what it does and its size. Nothing is added unasked. */
export function PluginSuggestion({ goalId }: { goalId: string }) {
  const [offers, setOffers] = useState<api.PluginOffer[]>([]);
  const key = (offer: api.PluginOffer) => `plugin ${offer.id} ${goalId}`;
  useEffect(() => {
    let gone = false;
    setOffers([]);
    // Not known: nothing is suggested, and the goal is as it is.
    api.suggestedPlugins(goalId).then((found) => gone || setOffers(found.filter((offer) => !isNotNow(key(offer)))), () => undefined);
    return () => {
      gone = true;
    };
  }, [goalId]);
  const [offer] = offers;
  if (!offer) return null;
  return <SuggestionPanel key={offer.id} offer={offer} onAdd={() => api.addPlugin(offer.id)} onClose={() => {
    sayNotNow(key(offer));
    setOffers(offers.slice(1));
  }} />;
}

export function SuggestionPanel({ offer, onAdd, onClose }: { offer: api.PluginOffer; onAdd: () => Promise<unknown>; onClose: () => void }) {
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
  return (
    <div className="panel next plugin-suggestion">
      <div role="status">
        <h2>{state === "added" ? `The ${offer.title} plugin is on` : `The ${offer.title} plugin fits this goal`}</h2>
        <p className="muted">
          {state === "added" ? "Lessons written from now on can use it, and so can the tutor. A lesson you have already can be built again to use it." : `${offer.about} It is ${megabytes(offer.size)} to download, and you can remove it in Settings → Plugins.`}
        </p>
        {error && <p className="error-text" role="alert">{error}</p>}
      </div>
      {state === "added" ? (
        <button type="button" className="btn secondary" onClick={onClose}>Done</button>
      ) : (
        <div className="plugin-actions">
          <button type="button" className="btn ghost" disabled={state === "adding"} onClick={onClose}>Not now</button>
          <button type="button" className="btn secondary" disabled={state === "adding"} aria-busy={state === "adding"} onClick={add}>{state === "adding" ? "Adding…" : `Add ${offer.title}`}</button>
        </div>
      )}
    </div>
  );
}
