/** A goal a tutor suggested (D67): what it would be called, and why. */
export interface Suggested {
  title: string;
  why: string;
}

/**
 * A tutor that replies in prose ends its reply with lines like "GOAL: Learn the chain rule | It is
 * used in every later step." This takes them out of the text: what is left to read, and the goals to
 * offer as buttons. Lines that don't name a goal in a few words stay as text. `streaming`: the reply
 * is still arriving, so a goal line that isn't finished yet is held back instead of flashing by.
 */
export function suggestedGoals(text: string, streaming = false): { rest: string; goals: Suggested[] } {
  const goals: Suggested[] = [];
  const rest: string[] = [];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    // In a list, bold, or with a Windows line ending: still a goal line. Inside a code block: text.
    const said = fenced ? undefined : /^\s*(?:[-*•]\s*|\d+[.)]\s*)?\**GOAL\**:\**\s*(.+?)\r?$/.exec(line)?.[1];
    const [name = "", ...why] = (said ?? "").split("|");
    const title = name.replace(/[*`]/g, "").replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim();
    if (!said || title.length < 3 || title.length > 120 || goals.length >= 6) {
      // A goal line still being written (the reply is streamed) isn't shown half-made.
      if (!(streaming && !fenced && /^\s*(?:[-*•]\s*|\d+[.)]\s*)?\**GOAL/.test(line))) rest.push(line);
      continue;
    }
    if (!goals.some((g) => g.title.toLowerCase() === title.toLowerCase())) goals.push({ title, why: why.join("|").replace(/\s+/g, " ").trim().slice(0, 300) });
  }
  return { rest: rest.join("\n").trimEnd(), goals };
}

/** A work of art a tutor named so the app can show it (D89). */
export interface NamedWork {
  artist: string | null;
  title: string;
  /** A lesson's figure caption: what to look at in it. */
  caption?: string;
}

/**
 * A tutor that can't show pictures ends its reply with lines like "ARTWORK: Raphael | Madonna of
 * the Meadow". This takes them out of the text: what is left to read, and the works to look up and
 * show. Read as the goal lines are: in a list or bold still counts, inside a code block doesn't,
 * and a line still being written isn't shown half-made.
 */
export function namedWorks(text: string, streaming = false): { rest: string; works: NamedWork[] } {
  const works: NamedWork[] = [];
  const rest: string[] = [];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const said = fenced ? undefined : /^\s*(?:[-*•]\s*|\d+[.)]\s*)?\**ARTWORK\**:\**\s*(.+?)\r?$/.exec(line)?.[1];
    const tidy = (t: string) => t.replace(/[*`_"“”<>]/g, "").replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim();
    const parts = (said ?? "").split("|").map(tidy);
    // "Artist | Title"; a title alone names a work too (an anonymous one, a building).
    const [artist, title] = parts.length > 1 ? [parts[0]! || null, parts.slice(1).join(" ")] : [null, parts[0] ?? ""];
    if (!said || title.length < 2 || title.length > 160 || (artist?.length ?? 0) > 100) {
      if (!(streaming && !fenced && /^\s*(?:[-*•]\s*|\d+[.)]\s*)?\**ARTWORK/.test(line))) rest.push(line);
      continue;
    }
    // More than three were asked not to be written: the rest aren't shown, as pictures or as text.
    if (works.length >= 3) continue;
    if (!works.some((w) => w.title.toLowerCase() === title.toLowerCase() && (w.artist ?? "").toLowerCase() === (artist ?? "").toLowerCase())) works.push({ artist, title });
  }
  return { rest: rest.join("\n").trimEnd(), works };
}

/** A worksheet a tutor offered to have made (WS5): how many problems, and what to call it. */
export interface OfferedWorksheet {
  count: number;
  title: string;
}

/**
 * A tutor that can't write a worksheet itself ends its reply with a line like "WORKSHEET: 10 |
 * Friday review". This takes it out of the text: what is left to read, and the worksheet to offer
 * as a button. Read as the goal lines are: in a list or bold still counts, inside a code block
 * doesn't, a line still being written isn't shown half-made. The first one counts; the number is
 * brought to one a worksheet can have. A line that isn't "a number | a title" stays as text.
 */
export function offeredWorksheet(text: string, streaming = false): { rest: string; sheet: OfferedWorksheet | null } {
  let sheet: OfferedWorksheet | null = null;
  const rest: string[] = [];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const said = fenced ? undefined : /^\s*(?:[-*•]\s*|\d+[.)]\s*)?\**WORKSHEET\**:\**\s*(.+?)\r?$/.exec(line)?.[1];
    const [n = "", ...name] = (said ?? "").split("|");
    // What comes first is a number, with at most a word after it ("10 problems"): a sentence or a heading that
    // happens to start with the word and hold a number stays as text.
    const asked = Number(/^\s*(\d{1,3})(\s+\p{L}+)?\s*$/u.exec(n)?.[1]);
    if (!said || !Number.isFinite(asked)) {
      if (!(streaming && !fenced && /^\s*(?:[-*•]\s*|\d+[.)]\s*)?\**WORKSHEET/.test(line))) rest.push(line);
      continue;
    }
    if (sheet) continue;
    const count = [5, 10, 15, 20].reduce((best, c) => (Math.abs(c - asked) < Math.abs(best - asked) ? c : best));
    sheet = { count, title: name.join("|").replace(/[*`_"“”<>]/g, "").replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim().slice(0, 120) };
  }
  return { rest: rest.join("\n").trimEnd(), sheet };
}

/** The quotes from the lesson's reading that a reply's numbers stand for, checked by the gateway (RL1b). */
export interface ReadingQuotes {
  sourceId: number;
  quotes: { n: number; quote: string }[];
}

/**
 * A reply's quotes from the reading (RL1b): the gateway keeps them in a fence after it, which is taken out of the
 * text. While the reply is still coming its quotes aren't checked yet, so the tutor's marks, [[…]], are hidden; the
 * reply as kept has numbers in their place.
 */
export function readingQuotes(text: string, streaming = false): { rest: string; cited: ReadingQuotes | null } {
  let cited: ReadingQuotes | null = null;
  const rest = text.replace(/\n*```reading-quotes\n([\s\S]*?)(?:```|$)/g, (_, body: string) => {
    try {
      const read = JSON.parse(body) as ReadingQuotes;
      if (Number.isInteger(read.sourceId) && Array.isArray(read.quotes)) cited = { sourceId: read.sourceId, quotes: read.quotes.filter((q) => Number.isInteger(q.n) && typeof q.quote === "string") };
    } catch {
      // Half a fence, as it streams: nothing to show yet.
    }
    return "";
  });
  return { rest: streaming ? rest.replace(/\s*\[\[[^[\]\n]*(?:\]\]|$)/g, "") : rest, cited };
}

/** A tutor's reply as the page shows it: the text, the goals to offer, the works to show, a worksheet to make and its quotes from the reading. */
export function replyParts(text: string, streaming = false): { rest: string; goals: Suggested[]; works: NamedWork[]; sheet: OfferedWorksheet | null; cited: ReadingQuotes | null } {
  const { rest: unquoted, cited } = readingQuotes(text, streaming);
  const { rest: unsheeted, sheet } = offeredWorksheet(unquoted, streaming);
  const { rest, works } = namedWorks(unsheeted, streaming);
  return { ...suggestedGoals(rest, streaming), works, sheet, cited };
}
