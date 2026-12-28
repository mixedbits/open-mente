import { dropTarget } from "./useGoalDrag.tsx";
import { expect, it } from "vitest";
import { grouped } from "./GoalFolders.tsx";
import type { NavRow } from "./AppShell.tsx";

function row(slug: string, depth = 0, folderId?: string): NavRow {
  return { g: { id: slug, slug, folderId }, depth } as NavRow;
}

it("keeps descendants with each root in sidebar order and shows empty folders", () => {
  const rows = [row("a", 0, "math"), row("b", 1), row("c", 2), row("d"), row("e", 0, "math")];
  const groups = grouped(rows, [
    { id: "math", name: "Math" },
    { id: "art", name: "Art" },
  ]);
  expect(groups.get("math")).toEqual([rows[0], rows[1], rows[2], rows[4]]);
  expect(groups.get("art")).toEqual([]);
  expect(groups.get("")).toEqual([rows[3]]);
});

it("keeps goals visible while folder metadata is missing", () => {
  const rows = [row("a", 0, "missing"), row("b", 1)];
  expect(grouped(rows, []).get("")).toEqual(rows);
});

it("only moves a current study root into another known group, including Unfiled", () => {
  const rows = [row("a", 0, "math"), row("b", 1), row("c"), row("space"), row("orphan")];
  rows[3]!.g.space = true;
  rows[4]!.g.parentSlug = "missing";
  const groups = grouped(rows, [{ id: "math", name: "Math" }, { id: "art", name: "Art" }]);
  expect(dropTarget(rows, "a", "", groups)).toBe(rows[0]!.g);
  expect(dropTarget(rows, "c", "math", groups)).toBe(rows[2]!.g);
  for (const id of ["b", "space", "orphan", "deleted"]) expect(dropTarget(rows, id, "art", groups)).toBeUndefined();
  for (const dest of ["math", "deleted", undefined]) expect(dropTarget(rows, "a", dest, groups)).toBeUndefined();
  expect(dropTarget(rows, "c", "", groups)).toBeUndefined();
});
