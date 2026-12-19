import { useEffect, useRef, useState } from "react";
import { CHECK_LINK } from "./links.ts";
import { Modal } from "./Modal.tsx";
import { addressToRead } from "./originalPage.ts";

/** Where a link goes, to be read before it is opened: the host, then the rest of the address, cut in the middle when long unless `whole`. */
export function linkToShow(href: string, whole: boolean): { host: string; rest: string; isCut: boolean } {
  const url = new URL(href);
  const full = url.pathname === "/" && !url.search && !url.hash ? "" : `${url.pathname}${url.search}${url.hash}`;
  const { host, rest } = addressToRead(href);
  const isCut = rest !== full;
  return { host, rest: whole ? full : rest, isCut };
}

/** The question about one link: where it goes, with Open and Cancel. The keyboard starts on Cancel; Escape closes it. */
export function LinkQuestion({ href, onClose }: { href: string; onClose: () => void }) {
  const [whole, setWhole] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  // After the dialog has opened (its own effect runs first) and put the keyboard on its first button.
  useEffect(() => cancel.current?.focus(), []);
  const { host, rest, isCut } = linkToShow(href, whole);
  function open() {
    window.open(href, "_blank", "noopener,noreferrer");
    onClose();
  }
  return (
    <Modal title="Open this link?" onClose={onClose}>
      <p>This link wasn't made by OpenMente. It goes to:</p>
      <p className="link-check-address">
        <strong>{host}</strong> <span className="muted">{rest}</span>
      </p>
      {isCut && (
        <button type="button" className="link" aria-expanded={whole} onClick={() => setWhole(!whole)}>
          {whole ? "Show less of the address" : "Show the whole address"}
        </button>
      )}
      <p className="hint">Everything in the address goes to that site. Open it only if you expected a link there.</p>
      <div className="actions">
        <button type="button" className="btn ghost" ref={cancel} onClick={onClose}>Cancel</button>
        <button type="button" className="btn" onClick={open}>Open</button>
      </div>
    </Modal>
  );
}

/** Asks about a link that isn't the app's own before it is opened (PI7, D156): shown when `openLinksOutside` asks. */
export function LinkCheck() {
  const [href, setHref] = useState<string | null>(null);
  useEffect(() => {
    const ask = (e: Event) => setHref((e as CustomEvent<string>).detail);
    window.addEventListener(CHECK_LINK, ask);
    return () => window.removeEventListener(CHECK_LINK, ask);
  }, []);
  if (!href) return null;
  return <LinkQuestion key={href} href={href} onClose={() => setHref(null)} />;
}
