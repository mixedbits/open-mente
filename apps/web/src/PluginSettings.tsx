import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";

/** Settings → Plugins: what is on this computer, each with a switch and Remove, and what was refused with why. */
export function PluginSettings() {
  const [list, setList] = useState<api.PluginList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The plugin being downloaded, and whether the published list is being fetched. */
  const [adding, setAdding] = useState<string | null>(null);
  const [looking, setLooking] = useState(true);
  /** What the published list is told by: it comes on its own, and holds up nothing else. */
  const [note, setNote] = useState<string | null>(null);
  const changes = useRef(0);
  const run = async (action: () => Promise<api.PluginList>) => {
    changes.current++;
    setBusy(true);
    setError(null);
    try {
      setList(await action());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const add = (id: string) => {
    setAdding(id);
    void run(() => api.addPlugin(id)).finally(() => setAdding(null));
  };
  // What is here is shown at once; what there is to add comes when the list does.
  useEffect(() => {
    let gone = false;
    const look = async () => {
      await run(api.listPlugins);
      let before = changes.current;
      try {
        let found = await api.findPlugins();
        // Something was changed while it was on its way: what it says of the plugins here is older than that.
        while (!gone && before !== changes.current) {
          before = changes.current;
          found = { ...(await api.listPlugins()), note: found.note };
        }
        if (gone) return;
        setList(found);
        setNote(found.note ?? null);
      } catch (err) {
        if (!gone) setNote((err as Error).message);
      } finally {
        if (!gone) setLooking(false);
      }
    };
    void look();
    return () => {
      gone = true;
    };
  }, []);
  return (
    <section className="page">
      <div className="page-head">
        <h1>Plugins</h1>
        <p className="lede">A plugin makes the app better at one kind of learning. One you add is off until you turn it on here. Turn it off or remove it whenever you like, for everyone who learns with this app: your lessons stay, and its figures are shown as pictures.</p>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {note && <p className="hint warn-text" role="status">{note}</p>}
      {list && <PluginRows list={list} busy={busy} looking={looking} adding={adding} onAdd={add} onTurn={(id, on) => void run(() => api.turnPlugin(id, on))} onRemove={(id) => void run(() => api.removePlugin(id))} />}
    </section>
  );
}

export function PluginRows({ list, busy, looking = false, adding = null, onAdd, onTurn, onRemove }: { list: api.PluginList; busy: boolean; looking?: boolean; adding?: string | null; onAdd: (id: string) => void; onTurn: (id: string, on: boolean) => void; onRemove: (id: string) => void }) {
  const { plugins, refused } = list;
  const updates = new Map(list.offers.filter((offer) => offer.update).map((offer) => [offer.id, offer]));
  const more = list.offers.filter((offer) => !offer.update);
  return (
    <>
      {plugins.length + refused.length + more.length === 0 && <div className="panel"><p className="muted plugin-none">{looking ? "Looking for plugins…" : "You have no plugins, and there are none to add yet. They will be listed here when there are."}</p></div>}
      {refused.map((plugin) => (
        <div key={plugin.id} className="panel plugin-row">
          <div>
            <strong>{plugin.name}</strong> <span className="badge muted">Not turned on</span>
            <p className="error-text" role="alert">{plugin.message}</p>
          </div>
          <Remove name={plugin.name} busy={busy} onRemove={() => onRemove(plugin.id)} ask={`Remove ${plugin.name} from this computer?`} />
        </div>
      ))}
      {plugins.map((plugin) => (
        <div key={plugin.id} className="panel plugin-row">
          <div>
            <strong>{plugin.title}</strong>{" "}
            <span className="hint">{plugin.version ? `version ${plugin.version}` : "being written, from a folder"}</span>
            {plugin.about && <p>{plugin.about}</p>}
            <p className="hint">Used in goals about {plugin.subjects.join(", ")}.{plugin.parts.length > 0 && ` It adds ${listed(plugin.parts)}.`}</p>
            {plugin.enabled && plugin.failing && <p className="hint warn-text">It failed several times just now, so it is left out for a few minutes. If this goes on, turn it off.</p>}
          </div>
          <div className="plugin-actions">
            <label className="plugin-switch">
              <input type="checkbox" role="switch" checked={plugin.enabled} aria-label={plugin.title} aria-disabled={busy} onChange={(e) => busy || onTurn(plugin.id, e.target.checked)} />
              {plugin.enabled ? "On" : "Off"}
            </label>
            {updates.has(plugin.id) && <AddButton offer={updates.get(plugin.id)!} busy={busy} adding={adding} onAdd={onAdd} />}
            <Remove name={plugin.title} busy={busy} onRemove={() => onRemove(plugin.id)} ask={`Remove ${plugin.title}? Its figures stay as pictures.`} />
          </div>
        </div>
      ))}
      {more.length > 0 && (
        <div className="plugin-more">
          <h2>Plugins you can add</h2>
          <p className="hint">Opening this page fetches the list from OpenMente's releases on GitHub. Nothing about you or your learning is sent.</p>
        </div>
      )}
      {more.map((offer) => (
        <div key={offer.id} className="panel plugin-row">
          <div>
            <strong>{offer.title}</strong> <span className="hint">version {offer.version} · {megabytes(offer.size)}</span>
            <p>{offer.about}</p>
            <p className="hint">Used in goals about {offer.subjects.join(", ")}.</p>
          </div>
          <div className="plugin-actions"><AddButton offer={offer} busy={busy} adding={adding} onAdd={onAdd} /></div>
        </div>
      ))}
    </>
  );
}

function AddButton({ offer, busy, adding, onAdd }: { offer: api.PluginOffer; busy: boolean; adding: string | null; onAdd: (id: string) => void }) {
  const [does, doing] = offer.update ? ["Update", "Updating"] : ["Add", "Adding"];
  const isAdding = adding === offer.id;
  return (
    <button type="button" className={`btn small ${offer.update ? "ghost" : ""}`} disabled={busy} aria-busy={isAdding} aria-label={`${isAdding ? doing : does} ${offer.title}`} title={offer.update ? `Version ${offer.version}, ${megabytes(offer.size)}` : undefined} onClick={() => onAdd(offer.id)}>
      {isAdding ? `${doing}…` : does}
    </button>
  );
}

export function megabytes(bytes: number): string {
  return bytes < 950_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${Math.round(bytes / 1_000_000)} MB`;
}

function Remove({ name, busy, ask, onRemove }: { name: string; busy: boolean; ask: string; onRemove: () => void }) {
  return <ConfirmButton className="btn ghost small" ask={ask} yes="Remove" disabled={busy} label={`Remove ${name}`} onConfirm={onRemove}>Remove</ConfirmButton>;
}

function listed(parts: string[]): string {
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
