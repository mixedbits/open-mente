import { useState, type ReactNode } from "react";
import * as api from "../api.ts";
import type { LessonChangeMade, LessonVersion, SessionView } from "../api.ts";
import { madeDate } from "../howMade.ts";
import { Modal } from "../Modal.tsx";
import { LessonView } from "./LessonView.tsx";

/**
 * A lesson's versions (LC1, D141): the tutor changes the lesson when asked, and each version is kept. One small
 * Versions control beside "How this was made", a line under each reply that changed it (what it did, Undo, Versions),
 * and the list, where any version can be read and brought back. Bringing one back keeps a new version, so it can be
 * undone in turn.
 */
export interface LessonVersions {
  /** The control beside "How this was made"; null while the lesson has only the version it was built as. */
  control: ReactNode;
  /** The line under a reply that changed the lesson. */
  changeLine: (change: LessonChangeMade) => ReactNode;
  /** The list, while it is open. */
  dialog: ReactNode;
}

/** What a version is called in the list. */
function versionLabel(v: LessonVersion): string {
  return `Version ${v.n}: ${v.summary}`;
}

/** What the tooltip on a version says: what was asked for it, if anything. */
function askedTip(v: LessonVersion): string | undefined {
  if (!v.asked) return undefined;
  return `You asked: “${v.asked}”`;
}

export function useLessonVersions(session: SessionView | null, onSession: (next: SessionView) => void): LessonVersions {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const versions = session?.versions ?? [];
  const latest = versions.at(-1) ?? null;

  async function restore(n: number, undo: boolean) {
    if (!session || !latest) return;
    setBusy(true);
    setError(null);
    try {
      onSession((await api.restoreVersion(session.id, n, latest.n, undo)).session);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const control = latest ? (
    <button type="button" className="link" title={`Changed in the conversation: ${latest.summary}`} onClick={() => setOpen(true)}>
      Versions
    </button>
  ) : null;

  function changeLine(change: LessonChangeMade) {
    return <ChangeLine change={change} latest={latest?.n ?? null} busy={busy} error={open ? null : error} onUndo={() => void restore(undoTarget(change), true)} onVersions={() => setOpen(true)} />;
  }

  const dialog =
    open && session ? (
      <VersionsDialog
        sessionId={session.id}
        versions={versions}
        band={session.band ?? null}
        busy={busy}
        error={error}
        onRestore={(n) => void restore(n, false)}
        onClose={() => {
          setOpen(false);
          setError(null);
        }}
      />
    ) : null;

  return { control, changeLine, dialog };
}

/** The version Undo brings back: the one just before the change. */
export function undoTarget(change: LessonChangeMade): number {
  return change.n - 1;
}

/** The line under a reply that changed the lesson: what it did, Undo (only while it is the latest change) and Versions. */
export function ChangeLine({ change, latest, busy, error, onUndo, onVersions }: { change: LessonChangeMade; latest: number | null; busy: boolean; error: string | null; onUndo: () => void; onVersions: () => void }) {
  // An earlier change is brought back from the list.
  const canUndo = latest === change.n;
  return (
    <p className="hint lesson-change">
      <span>{change.summary}</span>
      {canUndo && (
        <>
          {" · "}
          <button type="button" className="link" disabled={busy} title="Put the lesson back as it was before this change" onClick={onUndo}>
            Undo
          </button>
        </>
      )}
      {" · "}
      <button type="button" className="link" onClick={onVersions}>Versions</button>
      {canUndo && error && <span className="error-text" role="alert"> {error}</span>}
    </p>
  );
}

/** A lesson's versions, newest first: each with when it was made, View, and Restore (all but the one the lesson reads as now). */
export function VersionsList({ versions, busy, onView, onRestore }: { versions: LessonVersion[]; busy: boolean; onView: (n: number) => void; onRestore: (n: number) => void }) {
  const current = versions.at(-1)?.n;
  return (
    <ol className="lesson-versions" reversed>
      {[...versions].reverse().map((v) => (
        <li key={v.n} title={askedTip(v)}>
          <span>
            {versionLabel(v)} <span className="muted">· {madeDate(v.madeAt)}</span>
            {v.n === current && <span className="muted"> · now</span>}
          </span>
          <span className="lesson-version-actions">
            <button type="button" className="link" onClick={() => onView(v.n)}>View</button>
            {v.n !== current && (
              <button type="button" className="link" disabled={busy} title="Bring this version back; it can be undone" onClick={() => onRestore(v.n)}>
                Restore
              </button>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The list of a lesson's versions, newest first, each to read or bring back; the one being read under it. */
function VersionsDialog({ sessionId, versions, band, busy, error, onRestore, onClose }: { sessionId: string; versions: LessonVersion[]; band: api.Band | null; busy: boolean; error: string | null; onRestore: (n: number) => void; onClose: () => void }) {
  const [viewing, setViewing] = useState<{ n: number; lesson: NonNullable<SessionView["lesson"]> } | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);

  async function view(n: number) {
    setViewError(null);
    try {
      setViewing(await api.lessonVersion(sessionId, n));
    } catch (e) {
      setViewError((e as Error).message);
    }
  }

  return (
    <Modal title="Versions of this lesson" onClose={onClose} busy={busy}>
      <VersionsList versions={versions} busy={busy} onView={(n) => void view(n)} onRestore={onRestore} />
      {(error ?? viewError) && <p className="error-text" role="alert">{error ?? viewError}</p>}
      {viewing && (
        <section className="lesson-version-view" aria-label={`Version ${viewing.n}`}>
          <h3>Version {viewing.n}</h3>
          <LessonView lesson={viewing.lesson} band={band} />
        </section>
      )}
      <div className="actions">
        <button type="button" className="btn ghost" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}
