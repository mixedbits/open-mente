import { ladder, type Field } from "./ladders.ts";
import { rungAt, type FieldView, type SubfieldView } from "./view.ts";

/**
 * The standing text (K2): a template filled from computed facts, so it needs no model and can't
 * inflate a level (DESIGN §13a).
 */

const PERSONA: Partial<Record<Field, string>> = {
  Mathematics: "Mathematician",
  Physics: "Physicist",
  Chemistry: "Chemist",
  Biology: "Biologist",
  Programming: "Programmer",
  History: "Historian",
  Art: "Artist",
  Writing: "Writer",
  Music: "Musician",
  Economics: "Economist",
};

/** Ladders whose rung names are roles ("Undergraduate major") read as "undergraduate major level". */
const ROLE_LADDERS = new Set(["academic", "engineering", "practical"]);

export interface FieldText {
  field: string;
  /** "Mathematician — undergraduate level (Linear algebra, Calculus)." */
  headline: string;
  /** "Undergraduate level in Linear algebra (from practice), advanced high school level in Topology (from practice)." */
  summary: string;
  /** "Needs review: Group theory." — null when nothing is rusty. */
  rusty: string | null;
  /** Per subfield: what the rung held means, and what separates the learner from the next one. */
  details: string[];
}

const top = (s: SubfieldView) => Math.max(s.standing!.held, s.standing!.examined ?? -1);

/** From the ladder itself: a subfield's own list leaves out rungs that aren't on its learner's ladder (D132). */
function rungName(s: SubfieldView, rung: number): string {
  return ladder(s.ladder.id).rungs[rung]?.name ?? `rung ${rung + 1}`;
}

/** "undergraduate major level" / "B1 Intermediate" / "Grade 5". */
export function level(s: SubfieldView, rung: number): string {
  const name = rungName(s, rung);
  return ROLE_LADDERS.has(s.ladder.id) ? `${name.toLowerCase()} level` : name;
}

function examinedNote(s: SubfieldView): string {
  const st = s.standing!;
  return st.examined !== null && st.examined >= st.held ? "confirmed by exam" : "from practice";
}

/** "undergraduate level in Calculus (from practice)", "ahead in Probability", "no level yet in Topology". */
function standingPart(s: SubfieldView): string {
  const { ahead } = s.standing!;
  if (top(s) >= 0) return `${level(s, top(s))} in ${s.name} (${examinedNote(s)}${ahead ? ", and ahead" : ""})`;
  return ahead ? `ahead in ${s.name}` : `no level yet in ${s.name}`;
}

/** The subfields of a field where the learner holds a level or is ahead, in words: "Undergraduate level in Calculus (from practice)."; null when there are none. */
export function levelsHeld(f: FieldView): string | null {
  const subs = f.subfields.filter((s) => s.standing && s.rungs && (top(s) >= 0 || s.standing.ahead));
  if (!subs.length) return null;
  const ordered = subs.sort((a, b) => top(b) - top(a) || a.name.localeCompare(b.name));
  return `${capitalise(list(ordered.map(standingPart)))}.`;
}

/** What the rung held means, and what separates the learner from the next one. */
function detail(s: SubfieldView): string {
  const st = s.standing!;
  const t = top(s);
  const held = t >= 0 ? `At ${rungName(s, t)} in ${s.name}: ${rungAt(s.rungs, t)!.capability}` : `${s.name}: no level reached yet.`;
  const ahead = st.ahead ? ` Ahead: the ${st.ahead} topics are done already.` : "";
  return held + ahead + nextStep(s);
}

function nextStep(s: SubfieldView): string {
  const st = s.standing!;
  if (st.next) return ` To reach ${st.next.name}: ${st.next.entriesLeft} ${st.next.entriesLeft === 1 ? "topic" : "topics"} to go.`;
  if (st.unwritten) return ` The ${st.unwritten} topics aren't written yet.`;
  return ` That's the top level.`;
}

const capitalise = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const list = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

export function fieldText(f: FieldView): FieldText | null {
  const subs = f.subfields.filter((s) => s.standing && s.rungs);
  if (!subs.length) return null;
  const persona = PERSONA[f.field as Field] ?? f.field;

  // Headline: among the subfields on the field's main ladder (the one most of them use), the highest
  // rung held — at that rung or above — in at least two subfields, or in the only one that has a rung.
  const byLadder = new Map<string, SubfieldView[]>();
  for (const s of subs) byLadder.set(s.ladder.id, [...(byLadder.get(s.ladder.id) ?? []), s]);
  const main = [...byLadder.values()].sort((a, b) => b.length - a.length || Math.max(...b.map(top)) - Math.max(...a.map(top)))[0]!;
  const tops = main.map(top).sort((a, b) => b - a);
  // With only one subfield on a rung, the headline names that one rather than saying "starting out".
  const headRung = main.length === 1 || tops[1]! < 0 ? tops[0]! : tops[1]!;
  const named = main.filter((s) => top(s) >= headRung && headRung >= 0).map((s) => s.name);
  const ahead = subs.filter((s) => s.standing!.ahead).map((s) => s.name);
  let headline = `${persona} — starting out: no level reached yet.`;
  if (headRung >= 0) headline = `${persona} — ${level(main[0]!, headRung)} (${named.join(", ")}).`;
  else if (ahead.length) headline = `${persona} — ahead in ${list(ahead)}.`;

  const ordered = [...subs].sort((a, b) => top(b) - top(a) || a.name.localeCompare(b.name));
  const parts = ordered.map(standingPart);
  const rusty = ordered.filter((s) => s.standing!.rusty).map((s) => s.name);

  return {
    field: f.field,
    headline,
    summary: `${capitalise(list(parts))}.`,
    rusty: rusty.length ? `Needs review: ${rusty.join(", ")}. Reviews bring it back.` : null,
    details: ordered.map(detail),
  };
}

/** STANDING.md: the text, then each subfield's rungs with how much of each is mastered. */
export function renderStanding(fields: FieldView[]): string {
  const out = ["<!-- Generated by OpenMente from its database. Edits to this file are overwritten. -->", "", "# Standing", ""];
  const texts = fields.map(fieldText).filter((t): t is FieldText => t !== null);
  if (!texts.length) {
    out.push("Nothing yet: approve a roadmap and its concepts are placed in subjects, each with its levels.", "");
    return out.join("\n");
  }
  out.push(
    "Computed from your mastery, never by a model. A level is reached when you are proficient in 80% of its topics, by graded work, and in every level before it. *From practice*: not confirmed by a standing exam yet.",
    "",
  );
  for (const f of fields) {
    const t = fieldText(f);
    if (!t) continue;
    out.push(`## ${t.headline}`, "", t.summary, "");
    if (t.rusty) out.push(t.rusty, "");
    for (const d of t.details) out.push(`- ${d}`);
    out.push("");
    for (const s of f.subfields) {
      if (!s.rungs) continue;
      out.push(`### ${s.name} (${s.ladder.name} levels)`, "", "| Level | Topics | Reached |", "|---|---|---|");
      for (const r of s.rungs) out.push(`| ${r.name} | ${r.masteredCount} of ${r.entries.length} | ${r.met ? "✓" : ""} |`);
      out.push("");
    }
  }
  return out.join("\n");
}
