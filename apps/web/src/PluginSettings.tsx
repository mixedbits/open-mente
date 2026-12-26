import { useEffect, useRef, useState } from "react";
import { LuArrowUp, LuPlus, LuTrash2 } from "react-icons/lu";
import * as api from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";

/** Settings → Plugins: what is on this computer, each with a switch and Remove, and what was refused with why. */
export function PluginSettings() {
  const [list, setList] = useState<api.PluginList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The plugins being downloaded, each with how many bytes have come, and whether the published list is being fetched. */
  const [adding, setAdding] = useState<Record<string, number>>({});
  const [looking, setLooking] = useState(true);
  /** What the published list is told by: it comes on its own, and holds up nothing else. */
  const [note, setNote] = useState<string | null>(null);
  const changes = useRef(0);
  const change = async (action: () => Promise<api.PluginList>) => {
    changes.current++;
    setError(null);
    try {
      setList(await action());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      changes.current++;
    }
  };
  const run = async (action: () => Promise<api.PluginList>) => {
    setBusy(true);
    await change(action).finally(() => setBusy(false));
  };
  // A download holds up nothing else: the other plugins can be turned on, removed or added meanwhile.
  const add = (id: string, { offers }: api.PluginList, bytes = 0) => {
    setAdding((now) => ({ ...now, [id]: bytes }));
    const title = offers.find((offer) => offer.id === id)?.title ?? id;
    void change(() => api.addPlugin(id).catch((err: Error) => {
      throw new Error(`${title}: ${err.message}`);
    })).finally(() => setAdding(({ [id]: _done, ...rest }) => rest));
  };
  const isAdding = Object.keys(adding).length > 0;
  useEffect(() => {
    if (!isAdding) return;
    let isAsking = false;
    const timer = setInterval(() => {
      if (isAsking) return;
      isAsking = true;
      api.listPlugins().then(({ adding: came }) => setAdding((now) => Object.fromEntries(Object.entries(now).map(([id, bytes]) => [id, Math.max(bytes, came[id] ?? 0)]))), () => undefined).finally(() => (isAsking = false));
    }, 300);
    return () => clearInterval(timer);
  }, [isAdding]);
  // What is here is shown at once; what there is to add comes when the list does.
  useEffect(() => {
    let gone = false;
    const look = async () => {
      await run(async () => {
        const here = await api.listPlugins();
        // Being added when this page was left: asked for again, that is the same download.
        if (!gone) for (const [id, bytes] of Object.entries(here.adding)) add(id, here, bytes);
        return here;
      });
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
        <p className="lede">A plugin makes the app better at one kind of learning. One you add is off until you turn it on here, for everyone who learns with this app.</p>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {note && <p className="hint warn-text" role="status">{note}</p>}
      {list && <PluginRows list={list} busy={busy} looking={looking} adding={adding} onAdd={(id) => add(id, list)} onTurn={(id, on) => void run(() => api.turnPlugin(id, on))} onRemove={(id) => void run(() => api.removePlugin(id))} />}
    </section>
  );
}

export function PluginRows({ list, busy, looking = false, adding = {}, onAdd, onTurn, onRemove }: { list: api.PluginList; busy: boolean; looking?: boolean; adding?: Record<string, number>; onAdd: (id: string) => void; onTurn: (id: string, on: boolean) => void; onRemove: (id: string) => void }) {
  const { plugins, refused } = list;
  const updates = new Map(list.offers.filter((offer) => offer.update).map((offer) => [offer.id, offer]));
  const more = list.offers.filter((offer) => !offer.update);
  return (
    <>
      {plugins.length + refused.length + more.length === 0 && <div className="panel"><p className="muted plugin-none">{looking ? "Looking for plugins…" : "You have no plugins, and there are none to add yet. They will be listed here when there are."}</p></div>}
      {refused.map((plugin) => (
        <div key={plugin.id} className="panel plugin-card">
          <div className="plugin-head">
            <h2>{plugin.name}</h2>
            <span className="badge muted">Not turned on</span>
            <Remove name={plugin.name} busy={busy || plugin.id in adding} onRemove={() => onRemove(plugin.id)} ask={`Remove ${plugin.name} from this computer?`} />
          </div>
          <p className="error-text" role="alert">{plugin.message}</p>
        </div>
      ))}
      {plugins.map((plugin) => {
        const update = updates.get(plugin.id);
        return (
          <div key={plugin.id} className="panel plugin-card">
            <div className="plugin-head">
              <h2>{plugin.title} <span className="hint">{plugin.version ?? "being written, from a folder"}</span></h2>
              <label className="plugin-switch">
                {plugin.enabled ? "On" : "Off"}
                <input type="checkbox" role="switch" checked={plugin.enabled} aria-label={plugin.title} aria-disabled={busy} onChange={(e) => busy || onTurn(plugin.id, e.target.checked)} />
              </label>
              <Remove key={`${plugin.id in adding}`} name={plugin.title} busy={busy || plugin.id in adding} onRemove={() => onRemove(plugin.id)} ask={`Remove ${plugin.title} from this computer? Your lessons and what you saved with it stay, but its figures can't be played with. You can add it again.`} />
            </div>
            {plugin.about && <p>{plugin.about}</p>}
            <p className="hint">Used in goals about {plugin.subjects.join(", ")}.{plugin.parts.length > 0 && ` It adds ${listed(plugin.parts)}.`}</p>
            {plugin.enabled && plugin.failing && <p className="hint warn-text">It failed several times just now, so it is left out for a few minutes. If this goes on, turn it off.</p>}
            {update && (
              <div className="plugin-update">
                {plugin.id in adding ? <Download offer={update} bytes={adding[plugin.id]!} /> : (
                  <>
                    <span>Version {update.version} is out <span className="hint">· {megabytes(update.size)}</span></span>
                    <button type="button" className="btn small" aria-label={`Update ${plugin.title}`} onClick={() => onAdd(plugin.id)}><LuArrowUp aria-hidden="true" /> Update</button>
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
      {more.length > 0 && (
        <div className="plugin-more">
          <h2>Plugins you can add</h2>
          <p className="hint">Opening this page fetches the list from OpenMente's releases on GitHub. Nothing about you or your learning is sent.</p>
        </div>
      )}
      {more.map((offer) => (
        <div key={offer.id} className="panel plugin-card">
          <div className="plugin-head">
            <h2>{offer.title} <span className="hint">{offer.version} · {megabytes(offer.size)}</span></h2>
            {!(offer.id in adding) && <button type="button" className="btn small secondary" aria-label={`Add ${offer.title}`} onClick={() => onAdd(offer.id)}><LuPlus aria-hidden="true" /> Add</button>}
          </div>
          <p>{offer.about}</p>
          <p className="hint">Used in goals about {offer.subjects.join(", ")}.</p>
          {offer.id in adding && <div className="plugin-update"><Download offer={offer} bytes={adding[offer.id]!} /></div>}
        </div>
      ))}
    </>
  );
}

/** How far a download is; once all of it has come, it is checked and put in. */
function Download({ offer, bytes }: { offer: api.PluginOffer; bytes: number }) {
  const percent = Math.min(100, Math.floor((bytes / offer.size) * 100));
  const says = percent < 100 ? `Downloading ${offer.version}…` : "Installing…";
  return (
    <div className="plugin-download">
      <span>{says}</span>
      <span className="hint">{percent}% of {megabytes(offer.size)}</span>
      <div className="plugin-bar" role="progressbar" aria-label={`${offer.update ? "Updating" : "Adding"} ${offer.title}`} aria-valuenow={percent} aria-valuetext={`${says} ${percent}%`}>
        <span style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export function megabytes(bytes: number): string {
  return bytes < 950_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${Math.round(bytes / 1_000_000)} MB`;
}

function Remove({ name, busy, ask, onRemove }: { name: string; busy: boolean; ask: string; onRemove: () => void }) {
  return <ConfirmButton className="icon-btn" ask={ask} yes="Remove" disabled={busy} label={`Remove ${name}`} onConfirm={onRemove}><LuTrash2 aria-hidden="true" /></ConfirmButton>;
}

function listed(parts: string[]): string {
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
