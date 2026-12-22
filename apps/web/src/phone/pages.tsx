import { useEffect, useState } from "react";
import type { PhoneState } from "./usePhone.ts";

/** The pages of an assignment being added on the computer (HW1c), photographed one after another, in order. */
export function PagesCard({ phone }: { phone: PhoneState }) {
  const { pagesSent, sendPage, busy } = phone;
  const [file, setFile] = useState<File | null>(null);
  const [shot, setShot] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return setShot(null);
    const url = URL.createObjectURL(file);
    setShot(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const next = (pagesSent ?? 0) + 1;
  return (
    <section>
      <h2>Your assignment's pages</h2>
      <div className="phone-question phone-tutor">
        <p className="hint" role="status">
          {pagesSent ? `${pagesSent === 1 ? "1 page" : `${pagesSent} pages`} sent to your computer. Take the next one, or go on there: once the assignment is added, this link ends.` : "Take a photo of each page, in order. They show in the assignment you are adding on your computer."}
        </p>
        <label className={`btn secondary ${busy !== null ? "disabled" : ""}`}>
          {file ? "Take the photo again" : `Take a photo of page ${next}`}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            disabled={busy !== null}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              e.target.value = "";
            }}
          />
        </label>
        {shot && <img className="phone-tutor-shot" src={shot} alt={`Page ${next}, to send`} />}
        {file && (
          <div className="phone-send">
            <button type="button" className="btn" disabled={busy !== null} onClick={() => void sendPage(file).then((ok) => ok && setFile(null))}>
              {busy === "page" ? "Sending…" : "Send this page"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
