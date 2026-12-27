import { useState } from "react";
import { ACCEPT, FileTextError, readFileText } from "./fileText.ts";
import type { ChosenPdf } from "./pdfChoice.ts";

/**
 * "Upload a PDF or text file": reads it into text for the field next to it (which stays editable).
 * `onText` gets the text and the file's name without its extension.
 */
export function FileTextButton({ maxChars, onText, onPdf, label = "Upload a PDF or text file" }: { maxChars: number; onText: (text: string, name: string, info?: { truncated: number; leftOut?: string[] }) => void; /** Told the PDF (and null when another kind of file replaces it): it can be kept whole with the goal (D97, D133). */ onPdf?: (pdf: ChosenPdf | null) => void; label?: string }) {
  const [state, setState] = useState<{ busy: boolean; note: string | null; error: string | null }>({ busy: false, note: null, error: null });

  async function pick(file: File | undefined) {
    if (!file) return;
    setState({ busy: true, note: null, error: null });
    try {
      const r = await readFileText(file, maxChars, !!onPdf);
      onText(r.text, file.name.replace(/\.[^.]+$/, ""), { truncated: r.truncated ?? 0, leftOut: r.leftOut });
      onPdf?.(r.pages ? { file, pages: r.pages, pageTexts: r.pageTexts ?? [], encrypted: !!r.encrypted, text: r.text, longer: r.truncated > 0, send: "pdf" } : null);
      if (r.pages && !r.text) {
        setState({ busy: false, error: null, note: `${file.name} is a scan: ${r.pages} page${r.pages === 1 ? "" : "s"} with no text in ${r.pages === 1 ? "it" : "them"}.` });
        return;
      }
      const size = `${r.text.length.toLocaleString()} characters${r.pages ? ` from ${r.pages} page${r.pages === 1 ? "" : "s"}` : ""}`;
      setState({
        busy: false,
        error: null,
        note: `Read ${size} of ${file.name}${r.truncated ? ` (the last ${r.truncated.toLocaleString()} didn't fit)` : ""}. Check it below and edit anything that came out wrong.`,
      });
    } catch (err) {
      setState({ busy: false, note: null, error: err instanceof FileTextError ? err.message : "That file couldn't be read." });
    }
  }

  return (
    <div className="file-text">
      <label className={`btn ghost small file-pick ${state.busy ? "disabled" : ""}`}>
        <input
          type="file"
          accept={ACCEPT}
          disabled={state.busy}
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {state.busy ? "Reading…" : label}
      </label>
      {state.note && <span className="hint" role="status">{state.note}</span>}
      {state.error && <span className="error-text" role="alert">{state.error}</span>}
    </div>
  );
}
