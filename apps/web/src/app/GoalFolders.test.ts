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

it("groups and moves research spaces in their own folders", () => {
  const space = (slug: string, researchFolderId?: string) => {
    const r = { g: { id: slug, slug, space: true, researchFolderId }, depth: 0 } as NavRow;
    return r;
  };
  const rows = [space("paper", "papers"), space("book"), space("web", "papers")];
  const folders = [{ id: "papers", name: "Papers" }, { id: "empty", name: "Empty" }];
  const groups = grouped(rows, folders, "research");
  expect(groups.get("papers")).toEqual([rows[0], rows[2]]);
  expect(groups.get("empty")).toEqual([]);
  expect(groups.get("")).toEqual([rows[1]]);
  expect(dropTarget(rows, "book", "papers", groups, "research")).toBe(rows[1]!.g);
  expect(dropTarget(rows, "paper", "", groups, "research")).toBe(rows[0]!.g);
  expect(dropTarget(rows, "book", "", groups, "research")).toBeUndefined();
  // A study goal can't be dropped on a research folder, and a space can't be dropped on a goal folder.
  const study = { g: { id: "math", slug: "math" }, depth: 0 } as NavRow;
  const goalGroups = grouped([study], folders);
  expect(dropTarget([study], "math", "papers", goalGroups, "research")).toBeUndefined();
  expect(dropTarget(rows, "book", "papers", groups, "goal")).toBeUndefined();
});
