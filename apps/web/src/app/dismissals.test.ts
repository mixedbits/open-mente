import { describe, expect, it } from "vitest";
import { readDismissals, writeDismissals } from "./dismissals.ts";

/** A storage that keeps what is written to it. */
function memory(initial: string | null = null) {
  let value = initial;
  return {
    getItem: () => value,
    setItem: (_key: string, v: string) => {
      value = v;
    },
  };
}

describe("dismissed queue toasts, kept on this computer", () => {
  it("are read back as they were written", () => {
    const store = memory();
    writeDismissals(new Map([["a", "failed"], ["b", "ready"]]), store);
    expect([...readDismissals(store)]).toEqual([["a", "failed"], ["b", "ready"]]);
  });

  it("are none when nothing was kept, or what was kept can't be read", () => {
    expect(readDismissals(memory()).size).toBe(0);
    expect(readDismissals(memory("not json")).size).toBe(0);
    expect(readDismissals(memory('{"a":"failed"}')).size).toBe(0);
    expect([...readDismissals(memory('[["a","failed"],["b","gone"],[3,"ready"],["c"]]'))]).toEqual([["a", "failed"]]);
    expect(readDismissals(null).size).toBe(0);
  });

  it("lose nothing but themselves when they can't be written", () => {
    const full = { getItem: () => null, setItem: () => { throw new Error("full"); } };
    expect(() => writeDismissals(new Map([["a", "failed"]]), full)).not.toThrow();
  });
});
