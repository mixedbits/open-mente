import { describe, expect, it } from "vitest";
import { toolRequest } from "./model-tools.ts";

const request = 'OPENMENTE_TOOL {"name":"chess.best","arguments":{"x":2}}';

describe("a tool request", () => {
  it("is the last line of a reply, outside fences", () => {
    expect(toolRequest("Checking.\n" + request)).toEqual({ name: "chess.best", args: { x: 2 } });
    expect(toolRequest(request + "\nMore text.")).toBeNull();
    expect(toolRequest("\x60\x60\x60text\n" + request + "\n\x60\x60\x60")).toBeNull();
    expect(toolRequest('OPENMENTE_TOOL {"name":"chess.best","arguments":[]}')).toBeNull();
  });
});
