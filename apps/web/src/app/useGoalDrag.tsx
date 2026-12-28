import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import type { NavRow } from "./AppShell.tsx";

export function dropTarget(rows: NavRow[], goalId: string, target: string | undefined, groups: Map<string, NavRow[]>, kind: "goal" | "research" = "goal") {
  const row = rows.find((r) => r.g.id === goalId);
  if (!row || row.depth || row.g.parentSlug || (kind === "goal" ? row.g.space : !row.g.space) || target === undefined || !groups.has(target)) return;
  const filed = kind === "research" ? row.g.researchFolderId : row.g.folderId;
  if ((filed ?? "") !== target) return row.g;
}

// Pointer capture works in desktop webviews without changing native file-drop handling.
export function useGoalDrag(rows: NavRow[], groups: Map<string, NavRow[]>, move: (goal: NavRow["g"], id: string) => void, kind: "goal" | "research" = "goal") {
  const [drag, setDrag] = useState<{ title: string; target?: string | undefined; x: number; y: number } | null>(null);
  const latest = useRef({ rows, groups, move, kind });
  useEffect(() => {
    latest.current = { rows, groups, move, kind };
  });
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  function start(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0 || stop.current) return;
    const clicked = (e.target as Element).closest("button");
    const id = clicked?.closest<HTMLElement>("[data-move-root]")?.dataset.moveRoot;
    const sidebar = e.currentTarget.closest("nav");
    if (!id || !clicked || !sidebar || (e.pointerType === "touch" && !clicked.classList.contains("move-goal"))) return;
    const button = clicked,
      goal = id,
      nav = sidebar;
    const source = rows.find((r) => r.g.id === goal);
    if (!source) return;
    const title = kind === "research" ? source.g.statement.replace(/^Understand "(.*)"$/, "$1") : source.g.statement;
    const { pointerId, clientX, clientY } = e;
    let x = clientX,
      y = clientY,
      moving = false,
      frame = 0;
    button.setPointerCapture(pointerId);

    function destination() {
      const folder = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-folder-target]");
      return folder && nav.contains(folder) && folder.dataset.folderKind === latest.current.kind ? folder.dataset.folderTarget : undefined;
    }
    function render() {
      const target = destination();
      const { rows, groups, kind } = latest.current;
      setDrag({ title, x, y, target: dropTarget(rows, goal, target, groups, kind) ? target : undefined });
    }
    function scroll() {
      if (!button.isConnected) return cancel();
      const box = nav.getBoundingClientRect();
      const scroller = nav.scrollHeight > nav.clientHeight ? nav : document.scrollingElement;
      const top = Math.max(0, box.top);
      const bottom = Math.min(window.innerHeight, box.bottom);
      if (scroller && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
        const delta = y < top + 32 ? -8 : y > bottom - 32 ? 8 : 0;
        if (delta) {
          const before = scroller.scrollTop;
          scroller.scrollTop += delta;
          if (before !== scroller.scrollTop) render();
        }
      }
      frame = requestAnimationFrame(scroll);
    }
    function track(p: globalThis.PointerEvent) {
      if (p.pointerId !== pointerId) return;
      x = p.clientX;
      y = p.clientY;
      if (!moving) {
        if (Math.hypot(x - clientX, y - clientY) < 6) return;
        moving = true;
        frame = requestAnimationFrame(scroll);
      }
      render();
    }
    function lost(event: globalThis.PointerEvent) {
      if (event.pointerId === pointerId) cancel();
    }
    function cancel() {
      stop.current = null;
      cancelAnimationFrame(frame);
      setDrag(null);
      button.removeEventListener("pointermove", track);
      button.removeEventListener("pointerup", finish);
      document.removeEventListener("lostpointercapture", lost, true);
      button.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", cancel);
      if (moving) {
        // A captured pointerup can synthesize a click on the original goal.
        const reset = () => {
          button.removeEventListener("click", suppress, true);
          button.removeEventListener("pointerdown", reset);
          button.removeEventListener("keydown", reset);
        };
        const suppress = (event: MouseEvent) => {
          reset();
          if (!event.detail) return;
          event.preventDefault();
          event.stopPropagation();
        };
        button.addEventListener("click", suppress, { capture: true, once: true });
        button.addEventListener("pointerdown", reset, { once: true });
        button.addEventListener("keydown", reset, { once: true });
      }
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") cancel();
    }
    function finish(p: globalThis.PointerEvent) {
      if (p.pointerId !== pointerId) return;
      x = p.clientX;
      y = p.clientY;
      const target = destination();
      const { rows, groups, move, kind } = latest.current;
      const root = dropTarget(rows, goal, target, groups, kind);
      cancel();
      if (moving && root && target !== undefined) move(root, target);
    }
    stop.current = cancel;
    button.addEventListener("pointermove", track);
    button.addEventListener("pointerup", finish);
    document.addEventListener("lostpointercapture", lost, true);
    button.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", cancel);
  }
  const preview =
    drag &&
    createPortal(
      <div
        aria-hidden
        className="goal-preview"
        style={{ left: Math.min(drag.x + 12, window.innerWidth - 200), top: Math.min(drag.y + 12, window.innerHeight - 44) }}
      >
        {drag.title}
      </div>,
      document.body,
    );
  return { start, preview, target: drag?.target };
}
