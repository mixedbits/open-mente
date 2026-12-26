import { expect, test } from "vitest";
import { history } from "./history.ts";

const hand = (n: number) => ({ n, code: `holdem;200;AsKd;-;/${n}`, net: n, decisions: "" });
/** What the app keeps, shared by every page that is open. */
function app() {
  const kept = new Map<string, { id: string; at: string; data: unknown }>();
  let clock = 0;
  return {
    kept,
    record: (id: string, data: unknown) => void (data === null ? kept.delete(id) : kept.set(id, { id, at: new Date(++clock).toISOString(), data })),
    records: async () => [...kept.values()],
  };
}
test("two pages add to one session, and neither loses the other's hands", async () => {
  const host = app();
  const [one, two] = [history(host), history(host)];
  for (const [page, n] of [[one, 1], [one, 2], [two, 3], [two, 41], [one, 4]] as const) await page.keep("s", n, hand(n));
  expect((await two.sessions()).map(({ hands }) => hands.map(({ n }) => n))).toEqual([[41, 4, 3, 2, 1]]);
  expect(host.kept.size).toBe(2);
  await one.keep("s", 3);
  await one.keep("other", 1, hand(1));
  await two.remove("s");
  await one.keep("other", 2, hand(2));
  expect((await one.sessions()).map(({ id, hands }) => [id, hands.length])).toEqual([["other", 2]]);
});
