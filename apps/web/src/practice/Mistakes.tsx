import { InlineText } from "../MathText.tsx";
import { MIX_UP_ADVICE, SLIP_ADVICE } from "../goalHome/mistakes.ts";
import { mixUp } from "../session/steps.ts";

/** A concept's mistakes on its page (GI4): its open mix-ups and its recent slips, apart, with what to do about each. */
export function Mistakes({ mixUps, slips }: { mixUps: readonly string[]; slips: readonly string[] }) {
  if (!mixUps.length && !slips.length) return null;
  return (
    <details className="score-working mistakes">
      <summary>Your mistakes here: {mistakesCount(mixUps.length, slips.length)}</summary>
      {mixUps.length > 0 && (
        <>
          <ul className="mistakes-list">{mixUps.map((m) => <li key={m}><InlineText text={mixUp(m)} /></li>)}</ul>
          <p className="hint">{MIX_UP_ADVICE}</p>
        </>
      )}
      {slips.length > 0 && (
        <>
          <ul className="mistakes-list">{slips.map((s, i) => <li key={i}><InlineText text={s} /></li>)}</ul>
          <p className="hint">{SLIP_ADVICE}</p>
        </>
      )}
    </details>
  );
}

/** "1 mix-up · 2 slips in the steps". */
export function mistakesCount(mixUps: number, slips: number): string {
  const parts: string[] = [];
  if (mixUps) parts.push(`${mixUps} mix-up${mixUps === 1 ? "" : "s"}`);
  if (slips) parts.push(`${slips} slip${slips === 1 ? "" : "s"} in the steps`);
  return parts.join(" · ");
}
