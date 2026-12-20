import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { startWithToken } from "./api/token.ts";
import { FindBar } from "./FindBar.tsx";
import { growTextBoxes } from "./growingBoxes.ts";
import { LinkCheck } from "./LinkCheck.tsx";
import { openLinksOutside } from "./links.ts";
import { showTitlesAsTips } from "./tips.ts";
import { copyFormulasAsWritten } from "./selection.ts";
import "./styles.css";

// First: the launch's token is read, and taken out of the address, before anything reads the address or asks the gateway (D152).
startWithToken();
openLinksOutside();
showTitlesAsTips();
copyFormulasAsWritten();
growTextBoxes();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
    <FindBar />
    <LinkCheck />
  </StrictMode>,
);
