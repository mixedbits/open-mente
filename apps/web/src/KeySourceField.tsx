import type { ReactNode } from "react";
import type { KeySource } from "./api.ts";

/** Where a provider's API key comes from (D154): a key saved by OpenMente, an environment variable, or a command. */
export type KeyFrom = KeySource["source"];

const CHOICES: { value: KeyFrom; label: string }[] = [
  { value: "store", label: "Saved key" },
  { value: "env", label: "Environment variable" },
  { value: "command", label: "Command" },
];

/** A character a backslash keeps as it is outside quotes: a space, a quote or a backslash. Before anything else it is a plain backslash (a Windows path). */
const ESCAPABLE = /[\s'"\\]/;

/**
 * A command line split into its program and arguments, the way a shell splits words, with nothing else a shell does:
 * no variables, no `~`, no globs, no pipes or `;`. Quotes group words ('…' as is; "…" with \" and \\). Null when a
 * quote is left open.
 */
export function splitCommandLine(line: string): string[] | null {
  const words: string[] = [];
  let word = "";
  let inWord = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    const next = line[i + 1];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else word += ch;
    } else if (quote === '"') {
      if (ch === "\\" && (next === '"' || next === "\\")) {
        word += next;
        i++;
      } else if (ch === '"') quote = null;
      else word += ch;
    } else if (/\s/.test(ch)) {
      if (inWord) words.push(word);
      word = "";
      inWord = false;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      inWord = true;
    } else if (ch === "\\" && next !== undefined && ESCAPABLE.test(next)) {
      word += next;
      inWord = true;
      i++;
    } else {
      word += ch;
      inWord = true;
    }
  }
  if (quote) return null;
  if (inWord) words.push(word);
  return words;
}

/** A command's words as one line `splitCommandLine` reads back the same: a word with a space, a quote or a backslash in double quotes. */
export function formatCommandLine(command: readonly string[]): string {
  return command.map(quoteWord).join(" ");
}

function quoteWord(word: string): string {
  if (word && !ESCAPABLE.test(word)) return word;
  return `"${word.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}

/** What the page says a provider's key comes from now. */
export function keySourceInUse(source: KeySource | undefined): string | null {
  if (!source) return null;
  if (source.source === "env") return `the environment variable ${source.id}`;
  if (source.source === "command") return `the command ${formatCommandLine(source.command)}`;
  return "a key saved by OpenMente";
}

/** What a choice sends: a key source for a variable or a command, when what is typed makes one; else nothing. */
export function keySourceFor(from: KeyFrom, envName: string, commandLine: string): Exclude<KeySource, { source: "store" }> | null {
  if (from === "env") return envName.trim() ? { source: "env", id: envName.trim() } : null;
  if (from === "command") {
    const command = splitCommandLine(commandLine);
    return command && command.length > 0 ? { source: "command", command } : null;
  }
  return null;
}

interface Props {
  providerLabel: string;
  from: KeyFrom;
  onFrom: (from: KeyFrom) => void;
  /** Where the key comes from now, as saved. */
  inUse?: KeySource | undefined;
  envName: string;
  onEnvName: (name: string) => void;
  commandLine: string;
  onCommandLine: (line: string) => void;
  /** The saved key's field (the page's own, with its hints). */
  savedKey: ReactNode;
  /** The button that checks the key (Connect). */
  action: ReactNode;
}

/** The API key's source: the choice, what each one needs, and which one is in use. */
export function KeySourceField({ providerLabel, from, onFrom, inUse, envName, onEnvName, commandLine, onCommandLine, savedKey, action }: Props) {
  const using = keySourceInUse(inUse);
  const openQuote = from === "command" && splitCommandLine(commandLine) === null;
  return (
    <div className="field">
      <div className="pills" role="radiogroup" aria-label={`Where the ${providerLabel} API key comes from`}>
        {CHOICES.map((c) => (
          <label key={c.value} className={`pill ${from === c.value ? "selected" : ""}`}>
            <input type="radio" name="key-from" checked={from === c.value} onChange={() => onFrom(c.value)} />
            {c.label}
          </label>
        ))}
      </div>
      {using && <span className="hint">In use: {using}.</span>}

      {from === "store" && savedKey}

      {from === "env" && (
        <label className="field">
          <span>Variable name</span>
          <div className="path">
            <input value={envName} spellCheck={false} autoComplete="off" placeholder="ANTHROPIC_API_KEY" onChange={(e) => onEnvName(e.target.value)} />
            {action}
          </div>
          <span className="hint">Read from OpenMente's environment each time a key is needed. Nothing is saved but the name.</span>
        </label>
      )}

      {from === "command" && (
        <label className="field">
          <span>Command</span>
          <div className="path">
            <input value={commandLine} spellCheck={false} autoComplete="off" placeholder="op read op://Private/Anthropic/credential" onChange={(e) => onCommandLine(e.target.value)} />
            {action}
          </div>
          {openQuote && <span className="hint error-text">A quote is left open.</span>}
          <span className="hint">
            What it prints is the key: a password manager's command line, for example. It runs directly, not in a shell, so pipes, variables and ~ don't work; give the program's full path if it isn't found. It gets only PATH and HOME, and may take up to 15 seconds. The key is kept in memory until OpenMente quits, never on disk; Connect reads it again.
          </span>
        </label>
      )}
    </div>
  );
}
