import { useGoalDrag } from "./useGoalDrag.tsx";
import { useGoalFolderList, useResearchFolderList } from "./FolderList.tsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LuChevronRight, LuFolder, LuFolderPlus, LuPencil, LuPlus, LuTrash2 } from "react-icons/lu";
import * as api from "../api.ts";
import { Modal } from "../Modal.tsx";
import type { NavRow, ShellProps } from "./AppShell.tsx";

type Kind = "goal" | "research";

export function grouped(rows: NavRow[], folders: { id: string; name: string }[], kind: Kind = "goal") {
  const groups = new Map<string, NavRow[]>();
  for (const f of folders) groups.set(f.id, []);
  const unfiled: NavRow[] = [];
  groups.set("", unfiled);
  let group = unfiled;
  for (const row of rows) {
    const filed = kind === "research" ? row.g.researchFolderId : row.g.folderId;
    if (!row.depth) group = groups.get(filed ?? "") ?? unfiled;
    group.push(row);
  }
  return groups;
}

type Edit =
  | { kind: "Delete folder"; folder: api.GoalFolder }
  | { kind: "New folder" }
  | { kind: "Rename folder"; folder: api.GoalFolder }
  | { kind: "Move to folder"; goal: api.Goal };

function readClosed(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(value)) return value.filter((id) => typeof id === "string");
  } catch {
    /* Storage may be disabled. */
  }
  return [];
}

function FolderSection({ kind, owner, rows, active, onMoved, onNew, children }: {
  kind: Kind;
  owner: string;
  rows: NavRow[];
  active: string | null;
  onMoved: ShellProps["onMoved"];
  onNew: () => void;
  children: (rows: NavRow[], move?: (g: api.Goal) => void) => ReactNode;
}) {
  const key = (kind === "research" ? "research.closed." : "goals.closed.") + owner;
  const [closed, setClosed] = useState(() => readClosed(key));
  const [edit, setEdit] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const goalList = useGoalFolderList();
  const researchList = useResearchFolderList();
  const { sorted, setFolders, retry, status } = kind === "research" ? researchList : goalList;
  const groups = grouped(rows, sorted, kind);
  const ready = (!busy || !!edit) && status === "ready";
  const apiKind = {
    deleteFolder: kind === "research" ? api.deleteResearchFolder : api.deleteGoalFolder,
    createFolder: kind === "research" ? api.createResearchFolder : api.createGoalFolder,
    renameFolder: kind === "research" ? api.renameResearchFolder : api.renameGoalFolder,
    move: kind === "research" ? api.moveResearchSpace : api.moveGoal,
  };
  const drag = useGoalDrag(rows, groups, (goal, id) => {
    if (ready) void save({ kind: "Move to folder", goal }, id);
  }, kind);
  const newFolder = useRef<HTMLButtonElement>(null);
  const affected = edit?.kind === "Delete folder" ? (groups.get(edit.folder.id)?.filter((row) => !row.depth).length ?? 0) : 0;
  const selected = sorted.length ? [...groups].find(([, items]) => items.some((r) => r.g.slug === active))?.[0] : undefined;
  useEffect(() => {
    if (selected !== undefined) setClosed((ids) => ids.filter((id) => id !== selected));
  }, [active, selected]);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(closed));
    } catch {
      /* Session only. */
    }
  }, [closed, key]);

  async function save(action: Edit, value: string) {
    setNotice("");
    setBusy(true);
    try {
      if (action.kind === "Delete folder") {
        const id = action.folder.id;
        await apiKind.deleteFolder(id);
        for (const { g, depth } of rows) {
          const filed = kind === "research" ? g.researchFolderId : g.folderId;
          if (!depth && filed === id) onMoved(g.id, null, kind);
        }
        setFolders((list) => list.filter((f) => f.id !== id));
        setClosed((ids) => ids.filter((i) => i !== id && i !== ""));
        requestAnimationFrame(() => newFolder.current?.focus());
      } else if (action.kind === "Move to folder") {
        await apiKind.move(action.goal.id, value || null);
        onMoved(action.goal.id, value || null, kind);
        setClosed((ids) => ids.filter((id) => id !== value));
      } else {
        const saved =
          action.kind === "New folder" ? await apiKind.createFolder(value) : await apiKind.renameFolder(action.folder.id, value);
        setFolders((list) => [...list.filter((f) => f.id !== saved.id), saved]);
      }
      setEdit(null);
      setError("");
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 404) {
        setEdit(null);
        retry((n) => n + 1);
        setError("");
        setNotice(kind === "research"
          ? "This research space or folder is no longer available. Check the updated list."
          : "This goal or folder is no longer available. Check the updated list.");
        return;
      }
      const message = e instanceof Error ? e.message : "Could not save changes.";
      if (edit) setError(message);
      else setNotice(message);
    } finally {
      setBusy(false);
    }
  }
  const cancel = () => {
    setEdit(null);
    setError("");
  };
  const research = kind === "research";
  const label = research ? "Research" : "Goals";
  const filedOf = (g: api.Goal) => (research ? g.researchFolderId : g.folderId);
  const newFolderLabel = research ? "New research folder" : "New folder";
  return (
    <>
      <div className={`nav-head${research ? " nav-section" : ""}`}>
        <span className="nav-label" style={{ marginRight: "auto" }}>
          {label}
        </span>
        <button
          type="button"
          className="nav-add"
          ref={newFolder}
          disabled={!ready}
          aria-label={newFolderLabel}
          title={newFolderLabel}
          onClick={() => setEdit({ kind: "New folder" })}
        >
          <LuFolderPlus aria-hidden />
        </button>
        <button type="button" className="nav-add" aria-label={research ? "New research space" : "New goal"} title={research ? "New research space" : "New goal"} onClick={onNew}>
          <LuPlus aria-hidden />
        </button>
      </div>
      {!edit && notice && (
        <div role="alert">
          {notice}{" "}
          <button className="link" onClick={() => setNotice("")}>
            Dismiss
          </button>
        </div>
      )}
      {status === "failed" && (
        <button className="btn ghost small" onClick={() => retry((n) => n + 1)}>
          Retry loading folders
        </button>
      )}
      {drag.preview}
      {!sorted.length
        ? children(rows)
        : [...sorted, { id: "", name: "Unfiled" }].map((folder) => {
            const { id, name } = folder;
            const items = groups.get(id)!;
            const open = !closed.includes(id);
            return (
              <div
                key={id}
                className="goal-folder"
                data-folder-kind={kind}
                data-folder-target={id}
                data-drop={drag.target === id || undefined}
                onPointerDown={ready ? drag.start : undefined}
              >
                <div className="nav-head">
                  <button
                    type="button"
                    className="folder-toggle"
                    aria-expanded={open}
                    title={id ? name : research ? "Research spaces without a folder" : "Goals without a folder"}
                    onClick={() => setClosed((ids) => (open ? [...ids, id] : ids.filter((i) => i !== id)))}
                  >
                    <LuChevronRight aria-hidden />
                    {id && <LuFolder aria-hidden />}
                    <span>{name}</span>
                    <small>{items.filter((r) => !r.depth).length}</small>
                  </button>
                  {id && (
                    <>
                      <button
                        type="button"
                        className="nav-add"
                        disabled={!ready}
                        title="Rename folder"
                        aria-label={`Rename folder ${name}`}
                        onClick={() => setEdit({ kind: "Rename folder", folder })}
                      >
                        <LuPencil aria-hidden />
                      </button>
                      <button
                        type="button"
                        className="nav-add"
                        disabled={!ready}
                        title="Delete folder"
                        aria-label={`Delete folder ${name}`}
                        onClick={() => setEdit({ kind: "Delete folder", folder })}
                      >
                        <LuTrash2 aria-hidden />
                      </button>
                    </>
                  )}
                </div>
                {open &&
                  (items.length ? (
                    children(items, !ready ? undefined : (goal) => setEdit({ kind: "Move to folder", goal }))
                  ) : (
                    <small className="folder-empty">{research ? "No research spaces" : "No goals"}</small>
                  ))}
              </div>
            );
          })}
      {edit && (
        <Modal title={edit.kind} busy={busy} onClose={cancel}>
          <form
            className="folder-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) void save(edit, String(new FormData(e.currentTarget).get("value")));
            }}
          >
            {edit.kind === "Delete folder" ? (
              <div>
                <strong>Delete “{edit.folder.name}”?</strong>
                <p>
                  {affected === 0
                    ? "This folder is empty."
                    : research
                      ? `${affected} ${affected === 1 ? "research space" : "research spaces"} will move to Unfiled.`
                      : `${affected} ${affected === 1 ? "goal" : "goals"} will move to Unfiled with all subgoals.`}{" "}
                  {research
                    ? "Their material, notes and conversations will stay intact."
                    : "Your lessons, notes, bookmarks and reviews will stay intact."}
                </p>
              </div>
            ) : edit.kind === "Move to folder" ? (
              <label className="field">
                <span>{edit.goal.statement}</span>
                <select name="value" defaultValue={filedOf(edit.goal) ?? ""}>
                  <option value="">{filedOf(edit.goal) ? "Remove from folder" : "No folder (Unfiled)"}</option>
                  {sorted.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="field">
                <span>Folder name</span>
                <input name="value" required maxLength={80} defaultValue={edit.kind === "Rename folder" ? edit.folder.name : ""} />
              </label>
            )}
            {error && <div role="alert">{error}</div>}
            <div className="actions">
              <button type="button" className="btn secondary" disabled={busy} onClick={cancel}>
                Cancel
              </button>
              <button className={edit.kind === "Delete folder" ? "btn danger" : "btn"} disabled={busy}>
                {edit.kind === "Delete folder" ? "Delete folder" : edit.kind === "Move to folder" ? "Move" : "Save"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

export function GoalFolders(props: Pick<ShellProps, "onMoved" | "onNewGoal"> & {
  owner: string;
  rows: NavRow[];
  active: string | null;
  children: (rows: NavRow[], move?: (g: api.Goal) => void) => ReactNode;
}) {
  return <FolderSection {...props} kind="goal" onNew={props.onNewGoal} />;
}

export function ResearchFolders(props: Pick<ShellProps, "onMoved" | "onNewSpace"> & {
  owner: string;
  rows: NavRow[];
  active: string | null;
  children: (rows: NavRow[], move?: (g: api.Goal) => void) => ReactNode;
}) {
  return <FolderSection {...props} kind="research" onNew={props.onNewSpace} />;
}
