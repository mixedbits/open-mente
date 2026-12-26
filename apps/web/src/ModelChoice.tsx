import { useEffect, useRef, useState } from "react";
import { invalidateActionEstimates, useModelsChanged } from "./CostEstimate.tsx";
import * as api from "./api/setup.ts";

/** A model's name without its provider: "anthropic/claude-opus-5-5" reads as claude-opus-5-5. */
const shortName = (ref: string) => ref.slice(ref.indexOf("/") + 1);

/** With more models than this (OpenRouter has hundreds) the list has a search field. */
const SEARCH_FROM = 8;

/** The models whose name or reference has every word typed, in any order. */
export function findModels<M extends { ref: string; label: string }>(models: readonly M[], query: string): M[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return models.filter((m) => {
    const text = `${m.label} ${m.ref}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** The room for a list that ends at the picker's right edge: to the window's left edge, or that of whatever would cut it off. */
function roomFor(box: HTMLElement): number {
  let left = 0;
  for (let el = box.parentElement; el && el !== document.body; el = el.parentElement) {
    if (getComputedStyle(el).overflowX !== "visible") left = Math.max(left, el.getBoundingClientRect().left);
  }
  return box.getBoundingClientRect().right - left - 8;
}

const JOB: Record<api.Role, string> = { planner: "Planner", tutor: "Tutor", grader: "Grader", drill: "Drill" };

/**
 * A job's model, where the job runs (MI1): its short name, and a click lists the connected models. Picking one sets
 * the job's model, the same as on the Model page: kept, and used everywhere the job runs. `onChanged`: the costs
 * shown beside it follow the new model.
 */
export function ModelChoice({ role, onChanged, disabled = false, compact = false }: {
  role: api.Role;
  onChanged?: () => void;
  disabled?: boolean;
  /** By a chat box's Send (MI2): the model's name alone, and the list opens upward. */
  compact?: boolean;
}) {
  const [roles, setRoles] = useState<Awaited<ReturnType<typeof api.getRoles>> | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [room, setRoom] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLSpanElement | null>(null);
  // A click anywhere else closes the list.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  // The search field has the focus, so the model in use is brought into view.
  useEffect(() => {
    if (open) box.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open]);
  // Changed by another picker on the page, or the Model page: read again.
  const models = useModelsChanged();
  useEffect(() => {
    let live = true;
    api
      .getRoles()
      .then((r) => live && setRoles(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [models]);
  // A job's model that is no longer connected isn't used: the main model is, as the Model page says.
  const own = roles?.roles[role];
  const current = roles ? (own && roles.available.some((m) => m.ref === own) ? own : roles.primary) : null;
  // Nothing to choose between: the picker isn't shown.
  if (!roles || !current || roles.available.length < 2) return null;

  const searches = roles.available.length > SEARCH_FROM;
  const found = findModels(roles.available, query);

  async function pick(ref: string) {
    setOpen(false);
    if (ref === current) return;
    setSaving(true);
    setError(null);
    try {
      await api.saveRoles({ [role]: ref });
      invalidateActionEstimates();
      setRoles((r) => (r ? { ...r, roles: { ...r.roles, [role]: ref } } : r));
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The model couldn't be changed.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <span
      ref={box}
      className={compact ? "model-choice compact" : "model-choice"}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        // Only the list closes: a dialog around it stays open.
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        box.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }}
    >
      <button type="button" className="btn ghost small" aria-haspopup="true" aria-expanded={open} aria-label={`${JOB[role]} model: ${shortName(current)}. Change it`} disabled={saving || disabled} title={`${JOB[role]} model${role === "tutor" ? ", used by every tutor and your advisor" : ""}: ${current}. Change it here or on the Model page.`} onClick={() => { setQuery(""); if (box.current) setRoom(roomFor(box.current)); setOpen((o) => !o); }}>
        {compact ? "" : `${JOB[role]} model: `}<code>{shortName(current)}</code> ▾
      </button>
      {open && (
        <div className={searches ? "model-choice-list searches" : "model-choice-list"} style={searches ? { width: room } : undefined}>
          {searches && (
            <input
              type="search"
              autoFocus
              value={query}
              placeholder="Search models"
              aria-label="Search models"
              onChange={(e) => {
                setQuery(e.target.value);
                // The first one found, which Enter takes, is in view.
                box.current?.querySelector("ul")?.scrollTo(0, 0);
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                // Enter takes the first one found, and doesn't send the form around the picker.
                e.preventDefault();
                if (query.trim() && found[0]) void pick(found[0].ref);
              }}
            />
          )}
          <ul aria-label={`${JOB[role]} model`}>
            {found.map((m) => (
              <li key={m.ref}>
                <button type="button" aria-current={m.ref === current} autoFocus={!searches && m.ref === current} onClick={() => void pick(m.ref)}>
                  <span>{m.ref === current ? "✓ " : ""}{m.label}</span>
                  {m.label !== shortName(m.ref) && <code>{shortName(m.ref)}</code>}
                </button>
              </li>
            ))}
          </ul>
          {found.length === 0 && <p className="hint" role="status">No model matches “{query.trim()}”.</p>}
        </div>
      )}
      {error && <span className="error-text" role="alert">{error}</span>}
    </span>
  );
}
