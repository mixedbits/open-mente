import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Worksheet } from "./api.ts";
import { WorksheetHeaderCard } from "./WorksheetHeader.tsx";

const sheet = (more: Partial<Worksheet>): Worksheet =>
  ({ id: "w", code: "K7M2Q", title: "Friday quiz", header: { instructions: null, byline: null, fields: ["Name", "Date"], showGrade: true }, gradeNote: "Written for grade 4 (ages 9–10)", ...more }) as Worksheet;

describe("a worksheet's header on its page (WH1)", () => {
  it("shows the top of the printed page as it will look", () => {
    const html = renderToStaticMarkup(<WorksheetHeaderCard sheet={sheet({ header: { instructions: "Show your work.", byline: "Ms. Rivera · Period 3", fields: ["Name", "Class"], showGrade: true } })} onSaved={() => {}} />);
    for (const part of ["Friday quiz", "Ms. Rivera · Period 3", "Written for grade 4 (ages 9–10)", "Name", "Class", "Show your work.", "Edit header"]) expect(html).toContain(part);
  });

  it("leaves off the grade note when it is turned off, or there is no grade", () => {
    expect(renderToStaticMarkup(<WorksheetHeaderCard sheet={sheet({ header: { instructions: null, byline: null, fields: ["Name"], showGrade: false } })} onSaved={() => {}} />)).not.toContain("Written for");
    expect(renderToStaticMarkup(<WorksheetHeaderCard sheet={sheet({ gradeNote: null })} onSaved={() => {}} />)).not.toContain("Written for");
  });
});
