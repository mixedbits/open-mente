import type { PrintBlock, StoredReportCard } from "../api.ts";
import { EARLIER_CARD, effortText, hasObjectives, mixUps, objectivesText, passedByText, questionLine, slipsText, tutorComment, TUTOR_COMMENT_NOTE } from "./cardText.ts";
import { CARD_RATING_MEANS, cardCounts, cardRating, directionText, dotsOf, LEGEND, nextText, RATING_NAME, ratingOf, trendOf, warningOf } from "./rating.ts";

/**
 * A report card's text as it goes on paper (GI6b): the same lines as the card on screen, in the same order. The title
 * and whose card it is are added by the gateway, from the card it keeps. The concepts' history charts stay on screen.
 */
export function printBlocks({ card, current }: StoredReportCard): PrintBlock[] {
  const rating = cardRating(card);
  const blocks: PrintBlock[] = [
    { kind: "paragraph", text: `**${rating}.** ${CARD_RATING_MEANS[rating]}` },
    { kind: "paragraph", text: cardCounts(card), muted: true },
    { kind: "paragraph", text: passedByText(card), muted: true },
  ];
  if (!current) blocks.push({ kind: "paragraph", text: EARLIER_CARD, muted: true });
  for (const c of card.concepts) {
    const warning = warningOf(c, card.passedAt);
    if (warning) blocks.push({ kind: "paragraph", text: `**${warning.trend === "slipping" ? "Slipping" : "Recovering"}: ${c.title}.** ${warning.text}` });
  }
  const objectives = hasObjectives(card);
  const head = ["Concept", "Rating", "Direction", "Next", ...(objectives ? ["Objectives"] : [])];
  const rows = card.concepts.map((c) => {
    const trend = trendOf(c, card.passedAt);
    const rated = `${dotsOf(c)} ${RATING_NAME[ratingOf(c)]}${trend ? `, ${trend}` : ""}`;
    return [c.title, rated, directionText(c, card.passedAt), nextText(c, card.passedAt), ...(objectives ? [objectivesText(c) ?? "—"] : [])];
  });
  blocks.push({ kind: "table", head, rows }, { kind: "paragraph", text: LEGEND, muted: true });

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
  const comment = tutorComment(card);
  blocks.push(
    { kind: "heading", text: "Tutor's comment" },
    { kind: "paragraph", text: `**What went well:** ${comment.wentWell}` },
    { kind: "paragraph", text: `**What to practice:** ${comment.practice}` },
    { kind: "paragraph", text: TUTOR_COMMENT_NOTE, muted: true },
  );
  return blocks;
}
