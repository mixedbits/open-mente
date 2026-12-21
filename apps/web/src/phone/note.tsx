import { useEffect, useState } from "react";
import type { PhoneState } from "./usePhone.ts";

/**
 * A photo of their notes, kept in the goal's notebook (PT2): the first makes a note from this lesson, and each
 * after it is one more page of that note, until they start a new one. It shows in the notebook on the computer.
 */
export function NoteCard({ phone }: { phone: PhoneState }) {
  const { canNote, noting, addNote, newNote, busy } = phone;
  const [file, setFile] = useState<File | null>(null);
  const [shot, setShot] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  useEffect(() => {
    if (!file) return setShot(null);
    const url = URL.createObjectURL(file);
    setShot(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (!canNote) return null;
  const adding = busy === "note";
  async function add() {
    if (!file) return;
    // Cleared once kept; otherwise kept here, to try again.
    if (!(await addNote(file, title.trim(), !!noting))) return;
    setFile(null);
    setTitle("");
  }
  return (
    <section>
      <h2>Add to my notebook</h2>
      <div className="phone-question phone-tutor">
        {noting ? (
          <p className="hint" role="status">
            {noting.restarted && "That note was deleted or moved on your computer, so this page started a new one. "}
            Kept in your notebook{noting.title ? `: “${noting.title}”` : ""}, {noting.pages === 1 ? "1 page" : `${noting.pages} pages`}. Take another photo to add a page.{" "}
            <button type="button" className="btn small secondary" disabled={busy !== null} onClick={() => { newNote(); setFile(null); }}>
              Start a new note
            </button>
          </p>
        ) : (
          <p className="hint">Take a photo of your notes or working. It is kept as a note from this lesson, in this goal's notebook on your computer.</p>
        )}
        <label className={`btn secondary ${busy !== null ? "disabled" : ""}`}>
          {file ? "Take the photo again" : noting ? "Take a photo of the next page" : "Take a photo of my notes"}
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
        {shot && <img className="phone-tutor-shot" src={shot} alt="Your notes, to keep" />}
        {file && (
          <>
            {!noting && (
              <label className="field">
                <span>Title (optional)</span>
                <input type="text" value={title} maxLength={200} disabled={adding} placeholder="Named after the lesson if left empty" onChange={(e) => setTitle(e.target.value)} />
              </label>
            )}
            <div className="phone-send">
              <button type="button" className="btn" disabled={busy !== null} onClick={() => void add()}>
                {adding ? "Keeping it…" : noting ? "Add this page" : "Add to my notebook"}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
