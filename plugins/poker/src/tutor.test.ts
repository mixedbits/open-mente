import { expect, test, vi } from "vitest";
import { background } from "./background.ts";
import { questionAt } from "./tutor.ts";
import { hasSolver } from "./solver.ts";
import { answer } from "./answer.ts";

const pre = 'kind: poker.table\nseat A 200 AsKd\nseat B 200 QsQd\nstreet pre "A:p1 B:p2';
const block = pre + ' A:r5 B:c"\nstreet flop B:k cards=2c7dJh\nstreet turn B:k cards=4d';
test("only the acting hand, visible board and previous actions enter the solver", () => {
  const flop = block.split("\nstreet turn")[0]!;
  const expected = { small: 1, big: 2, stack: 200, hand: "AsKd", board: ["2c", "7d", "Jh"], moves: [["r5", "c"], ["k"]] };
  expect(questionAt(flop, -1)).toEqual(expected);
  expect(questionAt(block.replace("QsQd", "AcAd"), 7)).toEqual(expected);
  expect(questionAt(flop.replace(" AsKd", ""), -1)).toBeUndefined();
  expect(questionAt(pre + ' B:r5"', -1)).toBeUndefined();
  expect(questionAt(pre.replace("seat B", "seat C 200\nseat B") + '"', -1)).toBeUndefined();
  const full = flop.replace("B:k", '"B:k A:k"') + '\nstreet turn "B:k A:k" cards=4d\nstreet river B:k cards=5s';
  expect(questionAt(full, 10)?.board).toHaveLength(4);
  expect(questionAt(full, -1)?.moves).toHaveLength(4);
});

test.runIf(hasSolver())("the tutor tool solves a real hand before the flop", async () => {
  const result = await answer({ id: 1, method: "tool", name: "solve-spot", args: { block: pre + '"', step: -1 } });
  expect(result).toContain("chip EV");
  expect(result).not.toContain("QsQd");
});

test("late advice is dropped when the table moves on or closes", async () => {
  vi.useFakeTimers();
  try {
    const first = Promise.withResolvers<string>();
    const ask = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue("new");
    const analyze = background(ask);
    const save = vi.fn();
    const node = { isConnected: true };
    analyze(node, block, 3, "before", save);
    await vi.advanceTimersByTimeAsync(500);
    analyze(node, block, 7, "after", save);
    await vi.advanceTimersByTimeAsync(500);
    first.resolve("old");
    await vi.advanceTimersByTimeAsync(1);
    expect(save.mock.calls).toEqual([["after new"]]);
    analyze(node, block, 8, "closed", save);
    node.isConnected = false;
    await vi.advanceTimersByTimeAsync(500);
    expect(ask).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

test("malformed solver inputs are declined by both paths", async () => {
  const args = { block: "bad", step: -1 };
  expect(await answer({ id: 1, method: "tool", name: "solve-spot", args })).toBeNull();
  expect(await answer({ id: 1, method: "ask", kind: "table", data: { action: "solve", ...args } })).toBeNull();
});
