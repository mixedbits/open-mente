import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { lessonPage } from "./lesson.tsx";
import { usePhone } from "./usePhone.ts";
import "../styles.css";
import { growTextBoxes } from "../growingBoxes.ts";

/**
 * The page a phone opens to answer a lesson's questions (PH1, D78). It is served by the computer on
 * the local network and holds nothing of the lesson itself: the questions arrive encrypted, and
 * answers leave encrypted, with a key that came in the QR code after the "#" (which a browser never
 * sends). Submit grades an answer at once (PH4); a photo of handwritten work is read into the
 * answer box here, to be checked and corrected before it is submitted (PH5).
 */

function Phone() {
  const phone = usePhone();
  const { lesson, error, ended } = phone;

  if (!phone.linked) return <main className="phone"><h1>OpenMente</h1><p className="alert error">This link is incomplete. Scan the code shown on your computer.</p></main>;
  if (ended) return <main className="phone"><h1>OpenMente</h1><p className="alert muted-alert">{ended}</p></main>;
  if (!lesson) return <main className="phone"><h1>OpenMente</h1>{error ? <p className="alert error" role="alert">{error}</p> : <p className="muted thinking">Connecting to your computer…</p>}</main>;

  return lessonPage(lesson, phone);
}

growTextBoxes();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Phone />
  </StrictMode>,
);
