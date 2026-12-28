import { createRoot } from "react-dom/client";
import "../styles.css";
import { AskOnPhone, PhoneAnswers } from "../PhoneLink.tsx";

/** A page for the phone link's browser test (T47, D210): its buttons and warning, with no lesson around them. */
createRoot(document.getElementById("root")!).render(
  <PhoneAnswers target="/api/sessions/s1">
    {(button) => (
      <main>
        {button}
        <AskOnPhone k="q1" />
      </main>
    )}
  </PhoneAnswers>,
);
