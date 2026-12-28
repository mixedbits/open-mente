import { createRoot } from "react-dom/client";
import "../styles.css";
import GraphFigure from "../GraphFigure.tsx";

createRoot(document.getElementById("root")!).render(
  <main style={{ maxWidth: 760, margin: "0 auto" }}>
    <GraphFigure block={"title: Area under x^2\nintegral x^2 from 0 to 2"} />
  </main>,
);
