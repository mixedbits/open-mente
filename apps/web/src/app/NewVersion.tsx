import { useEffect, useRef, useState } from "react";
import * as api from "../api.ts";
import { appLink } from "../links.ts";
import { megabytes } from "../PluginSettings.tsx";

/** How often a page left open sees whether there is a new version, which the gateway looks for once a day. */
const LOOKS = 6 * 60 * 60_000;

/** That there is a newer OpenMente, or a newer version of a plugin, until it is dismissed. Neither is ever put in unasked. */
export function NewVersion() {
  const [newer, setNewer] = useState<api.Updates["newer"]>(null);
  const [updates, setUpdates] = useState<api.PluginUpdate[]>([]);
  /** Those being updated from here, whose note says how that went. */
  const under = useRef(new Set<string>());
  useEffect(() => {
    const look = () => void api.getUpdates().then(({ newer: found, plugins = [] }) => {
      setNewer(found);
      setUpdates((now) => [...now.filter(({ id }) => under.current.has(id)), ...plugins.filter(({ id }) => !under.current.has(id))]);
    }, () => undefined);
    look();
    const timer = setInterval(look, LOOKS);
    window.addEventListener(api.PLUGIN_ADDED, look);
    return () => {
      clearInterval(timer);
      window.removeEventListener(api.PLUGIN_ADDED, look);
    };
  }, []);
  return (
    <>
      {newer && <NewVersionNote newer={newer} onDismiss={() => {
        void api.sayNotNow(`version ${newer.version}`).catch(() => undefined);
        setNewer(null);
      }} />}
      {updates.map((update) => (
        <PluginUpdateNote key={`${update.id} ${update.version}`} update={update} onUpdate={() => {
          under.current.add(update.id);
          return api.addPlugin(update.id);
        }} onClose={(wasUpdated) => {
          if (!wasUpdated) void api.sayNotNow(`update ${update.id} ${update.version}`).catch(() => undefined);
          under.current.delete(update.id);
          setUpdates((all) => all.filter((each) => each !== update));
        }} />
      ))}
    </>
  );
}

/** A newer version of a plugin that is here: put in only when the learner says so. */
export function PluginUpdateNote({ update: { title, version, size, has }, onUpdate, onClose }: { update: api.PluginUpdate; onUpdate: () => Promise<unknown>; onClose: (wasUpdated: boolean) => void }) {
  const [state, setState] = useState<"offered" | "updating" | "updated">("offered");
  const [error, setError] = useState<string | null>(null);
  const update = () => {
    setState("updating");
    setError(null);
    onUpdate().then(() => setState("updated"), (err: Error) => {
      setError(err.message);
      setState("offered");
    });
  };
  if (state === "updated") {
    return <p className="alert muted-alert" role="status">The {title} plugin is now version {version}. A page you have open uses it once you open it again.{" "}<button type="button" className="link" onClick={() => onClose(true)}>Close</button></p>;
  }
  return (
    <p className="alert muted-alert" role="status">
      A new version of the {title} plugin is available: {version} (you have {has}, and it goes on working). It is {megabytes(size)} to download.{" "}
      {error && <span className="error-text">{error} </span>}
      <button type="button" className="link" disabled={state === "updating"} aria-busy={state === "updating"} onClick={update}>{state === "updating" ? "Updating…" : "Update"}</button>
      {state === "offered" && <>{" · "}<button type="button" className="link" onClick={() => onClose(false)}>Not now</button></>}
    </p>
  );
}

export function NewVersionNote({ newer: { version, about, page }, onDismiss }: { newer: NonNullable<api.Updates["newer"]>; onDismiss: () => void }) {
  return (
    <p className="alert muted-alert" role="status">
      OpenMente {version} is out. {about}{" "}
      <a {...appLink} href={page} target="_blank" rel="noreferrer noopener">Read about it and download it</a>{" · "}
      <button type="button" className="link" onClick={onDismiss}>Dismiss</button>
    </p>
  );
}
