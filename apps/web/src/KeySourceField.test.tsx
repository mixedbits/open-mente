import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { formatCommandLine, KeySourceField, keySourceFor, keySourceInUse, splitCommandLine, type KeyFrom } from "./KeySourceField.tsx";
import type { KeySource } from "./api.ts";

// Where a provider's API key comes from (D154): a saved key, an environment variable, or a command run without a shell.

describe("a command line", () => {
  it("is split into words, quotes grouping them, with nothing a shell would expand", () => {
    expect(splitCommandLine("op read op://Private/Anthropic/credential")).toEqual(["op", "read", "op://Private/Anthropic/credential"]);
    expect(splitCommandLine("  security  find-generic-password -s anthropic -w ")).toEqual(["security", "find-generic-password", "-s", "anthropic", "-w"]);
    expect(splitCommandLine(`pass show "my keys/anthropic"`)).toEqual(["pass", "show", "my keys/anthropic"]);
    expect(splitCommandLine(`echo 'a "b"' "c \\"d\\" \\\\"`)).toEqual(["echo", 'a "b"', 'c "d" \\']);
    expect(splitCommandLine(`a\\ b ''`)).toEqual(["a b", ""]);
    // Kept as typed: no variables, no ~, no globs, no command substitution, no ; or |.
    expect(splitCommandLine("x $HOME ~ * $(id) `id` ; rm | y")).toEqual(["x", "$HOME", "~", "*", "$(id)", "`id`", ";", "rm", "|", "y"]);
    // A Windows path keeps its backslashes.
    expect(splitCommandLine("C:\\Tools\\op.exe read x")).toEqual(["C:\\Tools\\op.exe", "read", "x"]);
    expect(splitCommandLine("")).toEqual([]);
  });

  it("with a quote left open is none", () => {
    expect(splitCommandLine(`op read "x`)).toBeNull();
    expect(splitCommandLine("op 'x")).toBeNull();
  });

  it("is written back so it splits the same", () => {
    const commands = [["op", "read", "op://Private/Anthropic/credential"], ["/opt/my tools/key", 'say "hi"', "back\\slash", ""], ["C:\\Tools\\op.exe"]];
    for (const command of commands) expect(splitCommandLine(formatCommandLine(command))).toEqual(command);
    expect(formatCommandLine(["op", "read", "a b"])).toBe('op read "a b"');
  });
});

describe("what is sent", () => {
  it("is a source for a variable or a command when one is typed, nothing for a saved key", () => {
    expect(keySourceFor("env", " MY_KEY ", "")).toEqual({ source: "env", id: "MY_KEY" });
    expect(keySourceFor("env", "  ", "")).toBeNull();
    expect(keySourceFor("command", "", "op read 'op://a b'")).toEqual({ source: "command", command: ["op", "read", "op://a b"] });
    expect(keySourceFor("command", "", "   ")).toBeNull();
    expect(keySourceFor("command", "", "op 'x")).toBeNull();
    expect(keySourceFor("store", "MY_KEY", "op")).toBeNull();
  });
});

describe("the source picker", () => {
  const render = (from: KeyFrom, inUse?: KeySource, commandLine = "") =>
    renderToStaticMarkup(
      <KeySourceField
        providerLabel="Anthropic"
        from={from}
        onFrom={() => {}}
        inUse={inUse}
        envName="MY_KEY"
        onEnvName={() => {}}
        commandLine={commandLine}
        onCommandLine={() => {}}
        savedKey={<input data-testid="saved-key" />}
        action={<button type="button">Connect</button>}
      />,
    );

  it("offers the three sources, the one chosen checked", () => {
    const html = render("env");
    expect(html).toContain("Saved key");
    expect(html).toContain("Environment variable");
    expect(html).toContain("Command");
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).toMatch(/<label class="pill selected"><input type="radio" name="key-from" checked=""\/>Environment variable/);
  });

  it("shows the saved key's field, the variable's name or the command, by the choice", () => {
    expect(render("store")).toContain('data-testid="saved-key"');
    expect(render("env")).toContain('value="MY_KEY"');
    expect(render("env")).not.toContain("saved-key");
    const command = render("command", undefined, "op read x");
    expect(command).toContain('value="op read x"');
    expect(command).toContain("not in a shell");
    expect(command).toContain("Connect");
  });

  it("says a quote is left open", () => {
    expect(render("command", undefined, "op 'x")).toContain("A quote is left open.");
    expect(render("command", undefined, "op 'x'")).not.toContain("A quote is left open.");
  });

  it("says which source is in use", () => {
    expect(render("store")).not.toContain("In use");
    expect(render("store", { source: "store" })).toContain("In use: a key saved by OpenMente.");
    expect(render("env", { source: "env", id: "MY_KEY" })).toContain("In use: the environment variable MY_KEY.");
    expect(keySourceInUse({ source: "command", command: ["op", "read", "a b"] })).toBe('the command op read "a b"');
  });
});
