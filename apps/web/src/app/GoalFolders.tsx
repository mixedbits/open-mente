import { useEffect, useState, type ReactNode } from "react";
import { LuChevronRight, LuFolder, LuFolderPlus, LuPencil, LuPlus } from "react-icons/lu";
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

type Edit = { kind: "New folder" } | { kind: "Rename folder"; folder: api.GoalFolder } | { kind: "Move to folder"; goal: api.Goal };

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
  const [folders, setFolders] = useState<api.GoalFolder[]>([]);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [status, setStatus] = useState("loading");
  const [attempt, retry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api
      .listGoalFolders()
      .then((list) => {
        if (live) {
          setFolders(list);
          setStatus("ready");
        }
      })
      .catch(() => {
        if (live) setStatus("failed");
      });
    return () => {
      live = false;
    };
  }, [attempt]);
  const sorted = [...folders].sort((a, b) => a.name.localeCompare(b.name));
  const groups = grouped(rows, sorted);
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
    setBusy(true);
    try {
      if (action.kind === "Move to folder") {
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
      setError(e instanceof Error ? e.message : "Could not save changes.");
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
          disabled={status !== "ready"}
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
      {status === "failed" && (
        <button className="btn ghost small" onClick={() => retry((n) => n + 1)}>
          Retry loading folders
        </button>
      )}
      {!sorted.length
        ? children(rows)
        : [...sorted, { id: "", name: "Unfiled" }].map((folder) => {
            const { id, name } = folder;
            const items = groups.get(id)!;
            const open = !closed.includes(id);
            return (
              <div key={id} className="goal-folder">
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
                    <button
                      type="button"
                      className="nav-add"
                      title="Rename folder"
                      aria-label={`Rename folder ${name}`}
                      onClick={() => setEdit({ kind: "Rename folder", folder })}
                    >
                      <LuPencil aria-hidden />
                    </button>
                  )}
                </div>
                {open &&
                  (items.length ? (
                    children(items, (goal) => setEdit({ kind: "Move to folder", goal }))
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
            {edit.kind === "Move to folder" ? (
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
              <button className="btn" disabled={busy}>
                {edit.kind === "Move to folder" ? "Move" : "Save"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
