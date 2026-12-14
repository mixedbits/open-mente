import { useState } from "react";
import { createPortal } from "react-dom";
import { LuSquareTerminal } from "react-icons/lu";
import type { QueueItem } from "./api.ts";
import { Modal } from "./Modal.tsx";
import { QueueOutput } from "./QueueOutput.tsx";

const LABEL = "Model output";

/**
 * A quiet icon in the corner of a being-built panel that opens what the model calls of its queue item write, as they
 * write it (QO2): for debugging. The output is followed only while the dialog is open.
 */
export function ModelOutputButton({ item, title }: { item: QueueItem; /** What is being built, as the panel says it. */ title: string }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  // The dialog goes outside the panel: the panel is a live region, and the output streaming in shouldn't be read out.
  let dialog = null;
  if (open) {
    dialog = createPortal(
      <Modal title={`${LABEL}: ${title}`} onClose={close}>
        <QueueOutput item={item} />
        <div className="actions">
          <button type="button" className="btn ghost" onClick={close} autoFocus>Close</button>
        </div>
      </Modal>,
      document.body,
    );
  }
  return (
    <>
      <button type="button" className="icon-btn model-output-btn" aria-label={LABEL} title={LABEL} onClick={() => setOpen(true)}>
        <LuSquareTerminal aria-hidden="true" />
      </button>
      {dialog}
    </>
  );
}
