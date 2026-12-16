import { useEffect, useId, useState } from "react";
import * as api from "./api.ts";
import type { Estimate, PdfChoice, PlanFrom } from "./api.ts";
import { CostHint } from "./CostEstimate.tsx";
import { MIN_TEXT } from "./fileText.ts";
import { isCorrected, isScan, SCAN_NEEDS, shownPick, TEXT_TOO_SHORT, type ChosenPdf } from "./pdfChoice.ts";

/** "Send the PDF" or "Send the text only", each with what it costs. The file's reader is named: it leaves this computer. */
export function PdfOptions({ choice, send, onSend, textHint }: { choice: PdfChoice; send: PlanFrom; onSend: (send: PlanFrom) => void; textHint: string }) {
  const name = useId();
  return (
    <fieldset>
      <legend>What your roadmap is planned from</legend>
      <div className="options" role="radiogroup">
        <label className={`option ${send === "pdf" ? "selected" : ""}`}>
          <input type="radio" name={name} checked={send === "pdf"} onChange={() => onSend("pdf")} />
          <span className="dot" aria-hidden="true" />
          <span className="option-label">Send the PDF <CostHint estimate={choice.pdf} /></span>
          <span className="option-hint">Its tables, figures and layout count. The file itself goes to {choice.provider} each time the roadmap is built.</span>
        </label>
        <label className={`option ${send === "text" ? "selected" : ""}`}>
          <input type="radio" name={name} checked={send === "text"} onChange={() => onSend("text")} />
          <span className="dot" aria-hidden="true" />
          <span className="option-label">Send the text only <CostHint estimate={choice.text} /></span>
          <span className="option-hint">{textHint}</span>
        </label>
      </div>
    </fieldset>
  );
}

/** The choice for a PDF that isn't kept yet; null when only its text can be sent, undefined until that is known. */
export function useChosenPdfChoice(pdf: ChosenPdf | null): PdfChoice | null | undefined {
  const [known, setKnown] = useState<{ file: File; choice: PdfChoice | null } | null>(null);
  const file = pdf?.file ?? null;
  useEffect(() => {
    if (!pdf) return;
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const ask = () =>
      api
        .getPdfChoice({ pages: pdf.pages, encrypted: pdf.encrypted, textChars: pdf.text.length })
        .then((choice) => live && setKnown({ file: pdf.file, choice }))
        // Not answered isn't "no": a scan waits for this.
        .catch(() => {
          if (live) again = setTimeout(ask, 3000);
        });
    void ask();
    return () => {
      live = false;
      clearTimeout(again);
    };
    // (Asked once a file: what it costs doesn't change with what is picked.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);
  return known && known.file === file ? known.choice : undefined;
}

/** What building from a chosen PDF costs as things are set; null when there is no choice to go by. */
export function chosenPdfCost(pdf: ChosenPdf | null, box: string, choice: PdfChoice | null | undefined): Estimate | null {
  if (!pdf || !choice) return null;
  if (isCorrected(pdf, box)) return choice.text;
  return choice[pdf.send];
}

/** Under an uploaded PDF: what is sent, or, once its text has been changed, that the text is what is planned from. */
export function ChosenPdfOptions({ pdf, box, choice, onChange }: { pdf: ChosenPdf; box: string; choice: PdfChoice | null | undefined; onChange: (pdf: ChosenPdf) => void }) {
  if (isScan(pdf) && !box.trim()) {
    if (choice) {
      return (
        <p className="hint" role="status">
          Your roadmap is planned from the scan itself <CostHint estimate={choice.pdf} />. The file goes to {choice.provider} each time the roadmap is built. If you type text in the box, only that text is sent.
        </p>
      );
    }
    return choice === null ? <p className="error-text" role="alert">{SCAN_NEEDS}</p> : null;
  }
  if (box.trim().length < MIN_TEXT) return <p className="hint" role="status">{TEXT_TOO_SHORT}</p>;
  if (isCorrected(pdf, box)) {
    return (
      <p className="hint" role="status">
        {isScan(pdf) ? "You typed the text" : "You changed the text"}, so your roadmap is planned from the text in the box, not from the PDF.
        {pdf.longer && " The PDF is longer than the box: the rest of it is left out."}
      </p>
    );
  }
  return (
    <>
      {choice && <PdfOptions choice={choice} send={pdf.send} onSend={(send) => onChange({ ...pdf, send })} textHint="The PDF stays on this computer." />}
      <p className="hint">
        If you change the text in the box, your roadmap is planned from that text instead.
        {pdf.longer && " The PDF is longer than the box, so the rest of it would then be left out."}
      </p>
    </>
  );
}

/** Where a roadmap is built again: the same choice for the PDF kept with the goal. Nothing when only text can be sent. */
export function KeptPdfOptions({ slug, kept, onChanged }: { slug: string; kept: api.GoalPdfChoice | null | undefined; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null);
  if (!kept) return null;
  const { providerId } = kept;
  function choose(send: PlanFrom) {
    setError(null);
    api.choosePlanFrom(slug, send, providerId).then(onChanged, (e: Error) => setError(e.message));
  }
  if (kept.scan) {
    return (
      <p className="hint">
        Planned from your scan, {kept.name}. The file goes to {kept.provider} each time the roadmap is built.
      </p>
    );
  }
  const textHint = kept.corrected ? "The text as you corrected it. The PDF stays on this computer." : "The PDF stays on this computer.";
  return (
    <div className="pdf-options">
      <PdfOptions choice={kept} send={shownPick(kept)} onSend={choose} textHint={textHint} />
      <p className="hint">Your PDF: {kept.name}</p>
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}
