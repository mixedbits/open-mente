import { useGoalDrag } from "./useGoalDrag.tsx";
import { useFolderList } from "./FolderList.tsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LuChevronRight, LuFolder, LuFolderPlus, LuPencil, LuPlus, LuTrash2 } from "react-icons/lu";
import * as api from "../api.ts";
import { Modal } from "../Modal.tsx";
import type { NavRow, ShellProps } from "./AppShell.tsx";

export function grouped(rows: NavRow[], folders: api.GoalFolder[]) {
  const groups = new Map<string, NavRow[]>();
  for (const f of folders) groups.set(f.id, []);
  const unfiled: NavRow[] = [];
  groups.set("", unfiled);
  let group = unfiled;
  for (const row of rows) {
    if (!row.depth) group = groups.get(row.g.folderId ?? "") ?? unfiled;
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

export function GoalFolders({
  owner,
  rows,
  active,
  onMoved,
  onNewGoal,
  children,
}: Pick<ShellProps, "onMoved" | "onNewGoal"> & {
  owner: string;
  rows: NavRow[];
  active: string | null;
  children: (rows: NavRow[], move?: (g: api.Goal) => void) => ReactNode;
}) {
  const key = "goals.closed." + owner;
  const [closed, setClosed] = useState(() => readClosed(key));
  const [edit, setEdit] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const { sorted, setFolders, retry, status } = useFolderList();
  const groups = grouped(rows, sorted);
  const ready = (!busy || !!edit) && status === "ready";
  const drag = useGoalDrag(rows, groups, (goal, id) => {
    if (ready) void save({ kind: "Move to folder", goal }, id);
  });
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
        await api.deleteGoalFolder(id);
        for (const { g, depth } of rows) {
          if (!depth && g.folderId === id) onMoved(g.id, null);
        }
        setFolders((list) => list.filter((f) => f.id !== id));
        setClosed((ids) => ids.filter((i) => i !== id && i !== ""));
        requestAnimationFrame(() => newFolder.current?.focus());
      } else if (action.kind === "Move to folder") {
        await api.moveGoal(action.goal.id, value || null);
        onMoved(action.goal.id, value || null);
        setClosed((ids) => ids.filter((id) => id !== value));
      } else {
        const saved =
          action.kind === "New folder" ? await api.createGoalFolder(value) : await api.renameGoalFolder(action.folder.id, value);
        setFolders((list) => [...list.filter((f) => f.id !== saved.id), saved]);
      }
      setEdit(null);
      setError("");
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 404) {
        setEdit(null);
        retry((n) => n + 1);
        setError("");
        setNotice("This goal or folder is no longer available. Check the updated list.");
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
  return (
    <>
      <div className="nav-head">
        <span className="nav-label" style={{ marginRight: "auto" }}>
          Goals
        </span>
        <button
          type="button"
          className="nav-add"
          ref={newFolder}
          disabled={!ready}
          aria-label="New folder"
          title="New folder"
          onClick={() => setEdit({ kind: "New folder" })}
        >
          <LuFolderPlus aria-hidden />
        </button>
        <button type="button" className="nav-add" aria-label="New goal" title="New goal" onClick={onNewGoal}>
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
                data-folder-target={id}
                data-drop={drag.target === id || undefined}
                onPointerDown={ready ? drag.start : undefined}
              >
                <div className="nav-head">
                  <button
                    type="button"
                    className="folder-toggle"
                    aria-expanded={open}
                    title={id ? name : "Goals without a folder"}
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
                    <small className="folder-empty">No goals</small>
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
                    : `${affected} ${affected === 1 ? "goal" : "goals"} will move to Unfiled with all subgoals.`}{" "}
                  Your lessons, notes, bookmarks and reviews will stay intact.
                </p>
              </div>
            ) : edit.kind === "Move to folder" ? (
              <label className="field">
                <span>{edit.goal.statement}</span>
                <select name="value" defaultValue={edit.goal.folderId ?? ""}>
                  <option value="">{edit.goal.folderId ? "Remove from folder" : "No folder (Unfiled)"}</option>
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
