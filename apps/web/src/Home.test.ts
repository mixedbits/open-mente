import { expect, it } from "vitest";
import { folderMatch } from "./Home.tsx";
import type { Goal } from "./api.ts";

it("filters lessons by the current root folder and restores every goal when cleared", () => {
  const goals = [
    { slug: "math", folderId: "school" },
    { slug: "limits", parentSlug: "math" },
    { slug: "art" },
  ] as (Goal & { parentSlug?: string })[];
  const slugs = goals.map(g => g.slug);
  expect(slugs.filter(folderMatch(goals, "school"))).toEqual(["math", "limits"]);
  expect(slugs.filter(folderMatch(goals, "unfiled"))).toEqual(["art"]);
  expect(slugs.filter(folderMatch(goals, ""))).toEqual(slugs);
  delete goals[0]!.folderId;
  expect(slugs.filter(folderMatch(goals, "unfiled"))).toEqual(slugs);
});
