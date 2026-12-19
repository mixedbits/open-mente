import type { PrintBlock, StoredReportCard } from "../api.ts";
import { COLUMNS_KEY, EARLIER_CARD, effortText, hasObjectives, keepPractising, levelText, levelWhy, mixUps, objectivesText, passedByText, questionLine, scoreText, slipsText, wentWellText } from "./cardText.ts";

/**
 * A report card's text as it goes on paper (GI6b): the same lines as the card on screen, in the same order. The title
 * and whose card it is are added by the gateway, from the card it keeps. The concepts' history charts stay on screen.
 */
export function printBlocks({ card, current }: StoredReportCard): PrintBlock[] {
  const blocks: PrintBlock[] = [{ kind: "paragraph", text: passedByText(card) }];
  if (!current) blocks.push({ kind: "paragraph", text: EARLIER_CARD, muted: true });
  blocks.push({ kind: "paragraph", text: COLUMNS_KEY, muted: true });
  const objectives = hasObjectives(card);
  const head = ["Concept", "Level", "Recent answers", ...(objectives ? ["Objectives"] : [])];
  const rows = card.concepts.map((c) => [c.title, `${levelText(c)}. ${levelWhy(c)}`, scoreText(c), ...(objectives ? [objectivesText(c) ?? "—"] : [])]);
  blocks.push({ kind: "table", head, rows });

  const missed = card.checkpoint?.missed ?? [];
  if (missed.length) {
    blocks.push({ kind: "heading", text: "Missed on the checkpoint" }, { kind: "list", items: missed.map((m) => `${questionLine(m.question)} (${m.concept})`) });
  }

  const found = mixUps(card);
  if (found.fixed.length || found.open.length || found.slips) {
    blocks.push({ kind: "heading", text: "Mix-ups" });
    const items = [...found.fixed.map((x) => `Fixed: ${x.text} (${x.concept})`), ...found.open.map((x) => `Still open: ${x.text} (${x.concept})`)];
    if (items.length) blocks.push({ kind: "list", items });
    if (found.slips) blocks.push({ kind: "paragraph", text: slipsText(found.slips), muted: true });
  }

  blocks.push({ kind: "paragraph", text: `**Effort:** ${effortText(card)}.` });
  const wentWell = wentWellText(card);
  if (wentWell) blocks.push({ kind: "paragraph", text: `**Went well:** ${wentWell}` });
  const practise = keepPractising(card);
  if (practise.length) blocks.push({ kind: "heading", text: "Keep practising" }, { kind: "list", items: practise.map((p) => `**${p.title}**: ${p.text}`) });
  return blocks;
}
