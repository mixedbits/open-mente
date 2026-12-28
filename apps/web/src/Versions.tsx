import type { ReactNode } from "react";
import { BlockText, styledRun } from "./BlockText.tsx";
import { FigureBlock } from "./FigureBlock.tsx";
import type { CopyLeftOut, CopyVersion, SnapshotBlock } from "./api.ts";

/**
 * A copy's versions (RT6, D144): one small control by Reader and Original opens the list. Each version shows when it
 * was made, what was asked and what it did, with **View** and **Restore**; the first is the copy as saved. A restore
 * is a version of its own, so it can be undone and nothing is lost. Saving a new copy of the page is here too.
 */

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The control's label: which version the copy is, of how many. */
export function versionLabel(versions: CopyVersion[]): string {
  const at = versions.findIndex((v) => v.current);
  return `Version ${at < 0 ? versions.length : at + 1}`;
}

/** What a version is, in a line: what was asked, else what it did. */
function versionTitle(version: CopyVersion): string {
  if (version.asked) return `“${version.asked}”`;
  return version.summary;
}

/** How much hidden text the copy left out (PI1). */
export function leftOutLabel(passages: number): string {
  const count = passages === 1 ? "1 passage" : `${passages} passages`;
  return `Hidden text left out: ${count}`;
}

/** Passages as a list of plain text, under a heading that opens them. */
function Passages({ summary, hint, passages }: { summary: string; hint: string; passages: string[] }) {
  if (!passages.length) return null;
  return (
    <details className="left-out">
      <summary>{summary}</summary>
      <p className="hint">{hint}</p>
      <ol>
        {passages.map((passage, i) => (
          <li key={i}>{passage}</li>
        ))}
      </ol>
    </details>
  );
}

/**
 * What the copy left out of the page (PI1), each opened to be read as plain text, never given to the tutor: the text
 * the page held but didn't show its readers, counted; and the descriptions of pictures that couldn't be saved.
 */
export function LeftOut({ leftOut }: { leftOut: CopyLeftOut }) {
  return (
    <>
      <Passages
        summary={leftOutLabel(leftOut.hidden.length)}
        hint="The page had this text but didn't show it (hidden text is where instructions for an AI are usually put). It isn't in your copy, and the tutor never reads it."
        passages={leftOut.hidden}
      />
      <Passages
        summary="Pictures that couldn't be saved: their descriptions"
        hint="The page's descriptions of pictures your copy doesn't show. They aren't in your copy, and the tutor never reads them."
        passages={leftOut.pictures}
      />
    </>
  );
}

const NOTHING_LEFT_OUT: CopyLeftOut = { hidden: [], pictures: [] };

export function VersionsMenu({
  versions,
  open,
  about,
  leftOut = NOTHING_LEFT_OUT,
  busy,
  saveNew,
  onToggle,
  onView,
  onRestore,
}: {
  versions: CopyVersion[];
  open: boolean;
  /** What the copy is, for the menu's tooltip: when it was saved, how long, and that highlights use it. */
  about: string;
  /** What the page hid from its readers, left out of the copy (PI1). */
  leftOut?: CopyLeftOut;
  busy: boolean;
  /** **Save a new copy** from the page, when the copy has a link: the action, as the reader makes it. */
  saveNew: ReactNode;
  onToggle: () => void;
  onView: (id: number) => void;
  onRestore: (id: number) => void;
}) {
  return (
    <div className="versions">
      <button type="button" className="btn ghost small" aria-expanded={open} title={about} onClick={onToggle}>
        {versionLabel(versions)} ▾
      </button>
      {open && (
        <section className="panel versions-menu" aria-label="Versions of your copy">
          <ol>
            {[...versions].reverse().map((v) => (
              <li key={v.id} className={v.current ? "current" : undefined}>
                <span className="hint">{when(v.at)}{v.current ? " · now" : ""}</span>
                <span>{versionTitle(v)}</span>
                {v.asked && <span className="hint">{v.summary}</span>}
                <span className="row-end">
                  <button type="button" className="link" onClick={() => onView(v.id)}>View</button>
                  {!v.current && <button type="button" className="link" disabled={busy} title="Puts this version back as a new version: Undo takes it back" onClick={() => onRestore(v.id)}>Restore</button>}
                </span>
              </li>
            ))}
          </ol>
          <p className="hint">{about}</p>
          <LeftOut leftOut={leftOut} />
          {saveNew}
        </section>
      )}
    </div>
  );
}

/** What a block of the tutor's words says on hover (RT8). */
export const TUTOR_WORDS = "Changed by the tutor at your request";

/** A version's block, its words marked as the tutor's when they are (RT8). */
function VersionBlock({ block }: { block: SnapshotBlock }) {
  const tutor = block.tutor ? { className: "reader-tutor", title: TUTOR_WORDS } : {};
  if (block.type === "code" && block.lang === "figure") return <div {...tutor}><FigureBlock block={block.text.trim()} /></div>;
  return <BlockText block={block} {...tutor}>{styledRun(block.text, block.styles, 0, block.text.length)}</BlockText>;
}

/** A version's text, read only, in place of the copy, with **Restore** and the way back. */
export function VersionView({ version, blocks, busy, onRestore, onClose }: { version: CopyVersion; blocks: SnapshotBlock[]; busy: boolean; onRestore: () => void; onClose: () => void }) {
  return (
    <section className="panel version-view" aria-label="A version of your copy">
      <div className="head-row">
        <strong>{when(version.at)}: {versionTitle(version)}</strong>
        <span className="row-end">
          {!version.current && <button type="button" className="btn small" disabled={busy} onClick={onRestore}>Restore</button>}
          <button type="button" className="btn ghost small" onClick={onClose}>Back to your copy</button>
        </span>
      </div>
      {blocks.map((b, i) => (
        <VersionBlock key={i} block={b} />
      ))}
    </section>
  );
}
