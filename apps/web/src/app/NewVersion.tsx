import { useEffect, useState } from "react";
import * as api from "../api.ts";
import { appLink } from "../links.ts";

/** How often a page left open sees whether there is a new version, which the gateway looks for once a day. */
const LOOKS = 6 * 60 * 60_000;

/** That there is a newer OpenMente, until it is dismissed: where to read about it and get it. */
export function NewVersion() {
  const [newer, setNewer] = useState<api.Updates["newer"]>(null);
  useEffect(() => {
    const look = () => void api.getUpdates().then(({ newer: found }) => setNewer(found), () => undefined);
    look();
    const timer = setInterval(look, LOOKS);
    return () => clearInterval(timer);
  }, []);
  if (!newer) return null;
  return <NewVersionNote newer={newer} onDismiss={() => {
    void api.sayNotNow(`version ${newer.version}`).catch(() => undefined);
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
