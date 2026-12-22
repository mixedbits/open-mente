import { describe, expect, it } from "vitest";
import { toolRequest } from "./model-tools.ts";

const request = 'OPENMENTE_TOOL {"name":"chess.best","arguments":{"x":2}}';

describe("a tool request", () => {
  it("is what a reply ends with", () => {
    expect(toolRequest("Checking.\n" + request)).toEqual({ name: "chess.best", args: { x: 2 } });
    expect(toolRequest(request + "\nMore text.")).toBeNull();
    // Nor does it matter how a model dresses it up.
    for (const dressed of ["\x60\x60\x60text\n" + request + "\n\x60\x60\x60", `**${request}**`, `  ${request}`, request.replace("TOOL ", "TOOL")]) expect(toolRequest(dressed), dressed).toEqual({ name: "chess.best", args: { x: 2 } });
    expect(toolRequest("\x60\x60\x60\n" + request + "\n\x60\x60\x60\nis how it is written.")).toBeNull();
    expect(toolRequest('OPENMENTE_TOOL {"name":"chess.best","arguments":[]}')).toBeNull();
  });
});
