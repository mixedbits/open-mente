import { describe, expect, it } from "vitest";
import { cost, unpricedNote } from "./Usage.tsx";

describe("a cost on the Usage page", () => {
  it("shows the sum alone when every call has a price", () => {
    const g = { costUsd: 2.81, unpricedCalls: 0, calls: 40 };
    expect(cost(g)).toBe("$2.81");
    expect(unpricedNote(g)).toBeNull();
  });

  it("marks a sum that leaves out calls with no price, and says how many on hover", () => {
    const g = { costUsd: 11.96, unpricedCalls: 3, calls: 90 };
    expect(cost(g)).toBe("$11.96+");
    expect(cost(g)).not.toContain("?");
    expect(unpricedNote(g)).toBe("Plus 3 calls to a model with no price set. Set its price under Prices below to count calls from now on.");
    expect(unpricedNote({ ...g, unpricedCalls: 1 })).toBe("Plus 1 call to a model with no price set. Set its price under Prices below to count calls from now on.");
  });

  it("says the price is unknown when no call has one", () => {
    const g = { costUsd: 0, unpricedCalls: 2, calls: 2 };
    expect(cost(g)).toBe("price unknown");
    expect(unpricedNote(g)).toBe("No price set for the model behind these 2 calls. Set one under Prices below to count calls from now on.");
  });
});
