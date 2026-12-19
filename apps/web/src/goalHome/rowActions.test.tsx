import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ConceptView } from "../api.ts";
import { rebuildHint, RowActions } from "./rowActions.tsx";
import type { RowTools } from "./rowTools.ts";

// The menu, open: its items as plain text, so a test can see what is in it.
vi.mock("../RowMenu.tsx", () => ({
  RowMenu: ({ items }: { items: { label: string; hint?: string }[] }) => (
    <ul className="menu">
      {items.map((item) => (
        <li key={item.label}>{`${item.label}|${item.hint ?? ""}`}</li>
      ))}
    </ul>
  ),
}));

const concept: ConceptView = { id: "a", title: "Limits", masteryCriteria: "", prereqs: [], status: "proficient", mastery: { estimate: 0.9, confidence: 1, evidenceCount: 3 }, lessons: 1 };

/** The tools a row reads, with the goal's own lesson under way on the concept or not, and its cards due. */
function tools({ underWay, due, rebuilt = false, taken = false }: { underWay: boolean; due: number; rebuilt?: boolean; taken?: boolean }): RowTools {
  const queuedLessons = rebuilt ? [{ id: "q", conceptId: "a", rebuild: true, state: "ready" }] : [];
  const ownLesson = underWay ? { status: "active", fresh: false, focusId: "a" } : null;
  const dueByConcept = new Map(due ? [["a", Array.from({ length: due }, () => ({}))]] : []);
  const noop = () => {};
  return {
    goal: { slug: "g", mode: "strict" },
    estimate: null,
    lastLesson: new Map(taken ? [["a", "s1"]] : []),
    lessons: { ownLesson, parked: [], queuedLessons, dueByConcept, queueView: { items: [], held: false }, setLookAgain: noop, queue: noop, queueChange: noop },
    breakDown: { setBreaking: noop },
    sameAs: { setLinking: noop, openLinking: noop, setRowError: noop, studyHere: noop },
    buildAgain: { again: null, setAgain: noop },
    reviewing: null,
    setReviewing: noop,
    onStudy: noop,
    onPractice: noop,
    onReadLesson: taken ? noop : undefined,
    onStartQueued: undefined,
    ownRoadmap: noop,
  } as unknown as RowTools;
}

/** The text of the row's main button. */
function mainLabel(rows: RowTools): string | undefined {
  const html = renderToStaticMarkup(<RowActions c={concept} rows={rows} />);
  return html.match(/<button[^>]*class="btn[^"]*"[^>]*>([^<]*)<\/button>/)?.[1];
}

/** The row's menu items, as "label|hint". */
function menu(rows: RowTools): string[] {
  const html = renderToStaticMarkup(<RowActions c={concept} rows={rows} />);
  return [...html.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]!);
}

describe("a proficient concept's button (RV4, CP1)", () => {
  it("says Continue lesson while a lesson on it is in progress", () => {
    expect(mainLabel(tools({ underWay: true, due: 0 }))).toBe("Continue lesson");
  });

  it("says Continue lesson with cards due too, and the cards are reviewed from the menu", () => {
    const rows = tools({ underWay: true, due: 2 });
    expect(mainLabel(rows)).toBe("Continue lesson");
    expect(menu(rows)).toContain("Review|2 cards due");
  });

  it("says Read lesson for the lesson taken, with Review in the menu when cards are due", () => {
    const rows = tools({ underWay: false, due: 1, taken: true });
    expect(mainLabel(rows)).toBe("Read lesson");
    expect(menu(rows)).toContain("Review|1 card due");
    expect(menu(rows).some((item) => item.startsWith("Read lesson"))).toBe(false);
  });

  it("says Review for the cards due when there is no lesson to read", () => {
    const rows = tools({ underWay: false, due: 2 });
    const html = renderToStaticMarkup(<RowActions c={concept} rows={rows} />);
    expect(mainLabel(rows)).toBe("Review");
    expect(html).toContain('title="2 cards due"');
  });

  it("says Start lesson once a lesson built again is ready, and that the one in progress goes when it is started", () => {
    const rows = tools({ underWay: true, due: 0, rebuilt: true });
    expect(mainLabel(rows)).toBe("Start lesson");
    expect(renderToStaticMarkup(<RowActions c={concept} rows={rows} />)).toContain("The one it replaces is thrown away when you start the new one");
  });

  it("says Review with nothing under way", () => {
    expect(mainLabel(tools({ underWay: false, due: 0 }))).toBe("Review");
  });
});

describe("Build it again's hint (QL1, CP1)", () => {
  it("says that starting the new lesson throws away the one in progress", () => {
    expect(rebuildHint(true)).toContain("once you start the new one, the one in progress is thrown away");
    expect(rebuildHint(false)).toBe("A new lesson in place of this one, with a focus if you like");
  });
});
