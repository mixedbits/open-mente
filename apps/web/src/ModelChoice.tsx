import { useEffect, useState } from "react";
import * as api from "./api/setup.ts";

/** A model's name without its provider: "anthropic/claude-opus-5-5" reads as claude-opus-5-5. */
const shortName = (ref: string) => ref.slice(ref.indexOf("/") + 1);

const JOB: Record<api.Role, string> = { planner: "Planner", tutor: "Tutor", grader: "Grader", drill: "Drill" };

/**
 * A job's model, where the job runs (MI1): its short name, and a click lists the connected models. Picking one sets
 * the job's model, the same as on the Model page: kept, and used everywhere the job runs. `onChanged`: the costs
 * shown beside it follow the new model.
 */
export function ModelChoice({ role, onChanged }: { role: api.Role; onChanged?: () => void }) {
  const [roles, setRoles] = useState<Awaited<ReturnType<typeof api.getRoles>> | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api
      .getRoles()
      .then((r) => live && setRoles(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const current = roles ? (roles.roles[role] ?? roles.primary) : null;
  // Nothing to choose between: the picker isn't shown.
  if (!roles || !current || roles.available.length < 2) return null;

  async function pick(ref: string) {
    setOpen(false);
    if (ref === current) return;
    setSaving(true);
    setError(null);
    try {
      await api.saveRoles({ [role]: ref });
      setRoles((r) => (r ? { ...r, roles: { ...r.roles, [role]: ref } } : r));
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The model couldn't be changed.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <span className="model-choice" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button type="button" className="btn ghost small" aria-haspopup="listbox" aria-expanded={open} disabled={saving} title={`${JOB[role]} model: ${current}. Change it here or on the Model page.`} onClick={() => setOpen((o) => !o)}>
        {JOB[role]} model: <code>{shortName(current)}</code> ▾
      </button>
      {open && (
        <ul className="model-choice-list" role="listbox" aria-label={`${JOB[role]} model`}>
          {roles.available.map((m) => (
            <li key={m.ref} role="option" aria-selected={m.ref === current}>
              <button type="button" onClick={() => void pick(m.ref)}>
                <span>{m.ref === current ? "✓ " : ""}{m.label}</span>
                {m.label !== shortName(m.ref) && <code>{shortName(m.ref)}</code>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <span className="error-text" role="alert">{error}</span>}
    </span>
  );
}
