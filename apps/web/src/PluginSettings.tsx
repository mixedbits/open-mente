import { useEffect, useState } from "react";
import * as api from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";

/** Settings → Plugins: what is on this computer, each with a switch and Remove, and what was refused with why. */
export function PluginSettings() {
  const [list, setList] = useState<api.PluginList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<api.PluginList>) => {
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
  useEffect(() => void run(api.listPlugins), []);
  return (
    <section className="page">
      <div className="page-head">
        <h1>Plugins</h1>
        <p className="lede">A plugin makes the app better at one kind of learning. Turn one off or remove it whenever you like, for everyone who learns with this app: your lessons stay, and its figures are shown as pictures.</p>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {list && <PluginRows list={list} busy={busy} onTurn={(id, on) => void run(() => api.turnPlugin(id, on))} onRemove={(id) => void run(() => api.removePlugin(id))} />}
    </section>
  );
}

export function PluginRows({ list, busy, onTurn, onRemove }: { list: api.PluginList; busy: boolean; onTurn: (id: string, on: boolean) => void; onRemove: (id: string) => void }) {
  const { plugins, refused } = list;
  return (
    <>
      {plugins.length === 0 && refused.length === 0 && <div className="panel"><p className="muted plugin-none">You have no plugins, and there are none to add yet. They will be listed here when there are.</p></div>}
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
            <Remove name={plugin.title} busy={busy} onRemove={() => onRemove(plugin.id)} ask={`Remove ${plugin.title}? Its figures stay as pictures.`} />
          </div>
        </div>
      ))}
    </>
  );
}

function Remove({ name, busy, ask, onRemove }: { name: string; busy: boolean; ask: string; onRemove: () => void }) {
  return <ConfirmButton className="btn ghost small" ask={ask} yes="Remove" disabled={busy} label={`Remove ${name}`} onConfirm={onRemove}>Remove</ConfirmButton>;
}

function listed(parts: string[]): string {
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
