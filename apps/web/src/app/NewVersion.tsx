import { useEffect, useState } from "react";
import * as api from "../api.ts";
import { appLink } from "../links.ts";
import { isNotNow, sayNotNow } from "./dismissals.ts";

/** How often a page left open sees whether there is a new version, which the gateway looks for once a day. */
const LOOKS = 6 * 60 * 60_000;

/** That there is a newer OpenMente, once for each version: where to read about it and get it. */
export function NewVersion() {
  const [newer, setNewer] = useState<api.Updates["newer"]>(null);
  useEffect(() => {
    const look = () => void api.getUpdates().then(({ newer: found }) => setNewer(found && !isNotNow(`version ${found.version}`) ? found : null), () => undefined);
    look();
    const timer = setInterval(look, LOOKS);
    return () => clearInterval(timer);
  }, []);
  if (!newer) return null;
  return <NewVersionNote newer={newer} onDismiss={() => {
    sayNotNow(`version ${newer.version}`);
    setNewer(null);
  }} />;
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
