import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { LuGripVertical, LuTrash2 } from "react-icons/lu";
import type { SpaceMaterial } from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";

export function MaterialSwitch({ title, count, onExpand }: { title: string; count: number; onExpand: () => void }) {
  return (
    <button type="button" className="contents-current" aria-expanded={false} onClick={onExpand}>
      <span className="contents-title" title={title}>{title}</span>
      <span className="contents-switch">Switch ({count}) <span aria-hidden="true">▾</span></span>
    </button>
  );
}

/** How far the pointer goes before a press on a material is a drag, not a click that opens it. */
const DRAG_FROM = 5;

/** The list with the one at `from` put at `to`. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

/** Where a row dragged `by` pixels lands: past each row whose middle its own leading edge has crossed. */
export function landing(rows: readonly { top: number; height: number }[], from: number, by: number): number {
  const row = rows[from]!;
  const middle = (r: { top: number; height: number }) => r.top + r.height / 2;
  if (by > 0) return from + rows.slice(from + 1).filter((r) => row.top + row.height + by > middle(r)).length;
  return from - rows.slice(0, from).filter((r) => row.top + by < middle(r)).length;
}

type Drag = { from: number; to: number; by: number; height: number };

/**
 * A space's materials, to open one, remove one, or put them in another order: dragged by the title or the grip (by
 * touch, the grip alone, so the page still scrolls), or with the arrow keys on the grip. Followed by pointer events:
 * the desktop app's web view keeps the browser's own drag and drop for files.
 */
export function SpaceMaterials({ material, openId, onOpen, onRemove, onReorder, onParent }: {
  material: SpaceMaterial[];
  openId: number | null;
  onOpen: (sourceId: number) => void;
  onRemove: (sourceId: number) => void;
  onReorder: (material: SpaceMaterial[]) => void;
  onParent: (sourceId: number, parentId: number | null) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  /** Ends the drag under way: when the list goes, or changes under it. */
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), [material]);
  /** The click that ends a drag doesn't open the material (a key's click, with no `detail`, always does). */
  const dragged = useRef(false);
  /** The grip a key moved: focused again once its row is in its new place. */
  const refocus = useRef<number | null>(null);
  const [said, setSaid] = useState("");
  useLayoutEffect(() => {
    if (refocus.current === null) return;
    list.current?.querySelector<HTMLElement>(`[data-grip="${refocus.current}"]`)?.focus();
    refocus.current = null;
  }, [material]);

  function press(e: ReactPointerEvent, from: number) {
    dragged.current = false;
    if (e.button !== 0 || !e.isPrimary) return;
    if ((e.target as Element).closest("select, label")) return;
    if (e.pointerType === "touch" && !(e.target as Element).closest("[data-grip]")) return;
    const box = list.current!;
    // Measured from the list's top, so a page that scrolls meanwhile doesn't move where the row lands.
    const top = () => box.getBoundingClientRect().top;
    const rows = [...box.querySelectorAll<HTMLElement>(".contents-doc")].map((row) => {
      const r = row.getBoundingClientRect();
      return { top: r.top - top(), height: r.height };
    });
    const gap = rows.length > 1 ? rows[1]!.top - rows[0]!.top - rows[0]!.height : 0;
    const start = e.clientY - top();
    let to = from;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      // Let go where the page wasn't told (a menu opened by a Ctrl-click): nothing is dragged.
      if (!ev.buttons) return end();
      const by = ev.clientY - top() - start;
      if (!dragged.current && Math.abs(by) < DRAG_FROM) return;
      dragged.current = true;
      to = landing(rows, from, by);
      setDrag({ from, to, by, height: rows[from]!.height + gap });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      stop.current = null;
      setDrag(null);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      end();
      if (dragged.current && to !== from) put(from, to);
    };
    const cancel = (ev: PointerEvent) => ev.pointerId === e.pointerId && end();
    const key = (ev: KeyboardEvent) => ev.key === "Escape" && end();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    stop.current = end;
  }

  function put(from: number, to: number) {
    onReorder(moved(material, from, to));
    setSaid(`${material[from]!.title}: now ${to + 1} of ${material.length}`);
  }

  /** How far a row is from its place while one is dragged: the dragged one follows the pointer, those it passed make room. */
  const shift = (i: number) => {
    if (!drag) return undefined;
    if (i === drag.from) return { transform: `translateY(${drag.by}px)` };
    if (i > drag.from && i <= drag.to) return { transform: `translateY(${-drag.height}px)` };
    if (i < drag.from && i >= drag.to) return { transform: `translateY(${drag.height}px)` };
    return undefined;
  };

  return (
    <div ref={list} className={`contents-list ${drag ? "dragging" : ""}`}>
      {material.map((m, i) => {
        const hasChildren = material.some((c) => c.parentSourceId === m.sourceId);
        const parents = material.filter((p) => p.sourceId !== m.sourceId && !p.parentSourceId);
        const children = material.filter((c) => c.parentSourceId === m.sourceId).length;
        return (
          <div key={m.sourceId} className={`contents-doc ${m.parentSourceId ? "is-child" : ""} ${drag?.from === i ? "dragged" : ""}`} style={shift(i)}>
            <div className="contents-row" onPointerDown={(e) => press(e, i)}>
              <button
                type="button"
                className="contents-grip"
                data-grip={m.sourceId}
                aria-label={`Move ${m.title}: up and down arrow keys`}
                title="Drag to reorder"
                onKeyDown={(e) => {
                  const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : i;
                  if (to === i) return;
                  e.preventDefault();
                  if (drag || to < 0 || to >= material.length) return;
                  refocus.current = m.sourceId;
                  put(i, to);
                }}
              >
                <LuGripVertical aria-hidden="true" />
              </button>
              <button type="button" className={`contents-open ${m.sourceId === openId ? "active" : ""}`} aria-current={m.sourceId === openId ? "true" : undefined} onClick={(e) => (dragged.current && e.detail > 0 ? undefined : onOpen(m.sourceId))}>{m.title}</button>
              <select
                className="contents-parent"
                aria-label={`Parent of ${m.title}`}
                title={hasChildren ? "A material with child materials stays at the top level" : "Parent material"}
                value={m.parentSourceId ?? ""}
                disabled={hasChildren}
                onChange={(e) => onParent(m.sourceId, e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">Top level</option>
                {parents.map((p) => (
                  <option key={p.sourceId} value={p.sourceId}>{p.title}</option>
                ))}
              </select>
            </div>
            <ConfirmButton className="icon-btn" label={`Remove ${m.title}`} ask={`Remove "${m.title}" from this space?${children ? ` Its ${children === 1 ? "child material stays" : `${children} child materials stay`} as top-level material${children === 1 ? "" : "s"}.` : ""} Its saved copy and highlights' marks go with it; your notes stay.`} yes="Remove it" onConfirm={() => onRemove(m.sourceId)}>
              <LuTrash2 aria-hidden="true" />
            </ConfirmButton>
          </div>
        );
      })}
      <span className="visually-hidden" role="status">{said}</span>
    </div>
  );
}
