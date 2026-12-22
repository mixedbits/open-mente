import { useEffect, useRef, type ReactNode } from "react";

/** Where MathLive puts its on-screen keyboard, once it is loaded. */
function keyboardTo(container: HTMLElement | null) {
  const keyboard = (window as unknown as { mathVirtualKeyboard?: { container: HTMLElement | null } }).mathVirtualKeyboard;
  if (keyboard && container && keyboard.container !== container) keyboard.container = container;
}

/**
 * A modal dialog (the browser's own <dialog>: focus stays inside, Escape closes, the page behind is
 * inert). For decisions that deserve a pause, like deleting progress, without taking over the page.
 */
export function Modal({ title, onClose, children, busy = false, keep = false, shown = true }: { title: string; onClose: () => void; children: ReactNode; busy?: boolean; /** Work is typed in it: a click outside doesn't close it (Escape and its own button do). */ keep?: boolean; /** False: closed, but what is in it stays, to be there when it is shown again. */ shown?: boolean }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const gone = useRef(false);
  useEffect(() => {
    const d = ref.current;
    gone.current = false;
    if (d && shown && !d.open) d.showModal();
    else if (d && !shown && d.open) d.close();
    if (!shown) keyboardTo(document.body);
  }, [shown]);
  useEffect(() => {
    const d = ref.current;
    gone.current = false;
    return () => {
      gone.current = true;
      keyboardTo(document.body);
      d?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-label={title}
      // The maths keyboard is put on the page, which is behind a dialog: brought into it while one of its fields is typed in.
      onFocus={() => keyboardTo(ref.current)}
      onCancel={(e) => {
        // A file picker closed without a file also says "cancel", from its input: not the dialog's.
        if (e.target !== e.currentTarget) return;
        // Escape: not while something irreversible is in flight.
        e.preventDefault();
        if (!busy) onClose();
      }}
      // The browser closed it itself (a second Escape can't be held back): the page follows, so what it was doing
      // behind a dialog nobody can see is stopped and the dialog can be opened again.
      onClose={() => {
        if (!gone.current && !ref.current?.open) onClose();
      }}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself, outside its content) closes it.
        if (e.target === ref.current && !busy && !keep) onClose();
      }}
    >
      <div className="modal-body">
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
