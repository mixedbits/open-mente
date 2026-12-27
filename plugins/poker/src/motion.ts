/** How long a card takes to be dealt, and how far apart two of them leave. */
const DEAL = 420;
const APART = 130;
const SOFT = "cubic-bezier(.2,.7,.2,1)";

const partsOf = (board: Element) => new Map([...board.querySelectorAll<SVGGElement>("svg [data-k]")].map((part) => [part.dataset.k!, part]));
const middle = (part: SVGGElement) => {
  const { x, y, width, height } = part.getBBox();
  return { x: x + width / 2, y: y + height / 2 };
};
const isCard = (part: SVGGElement) => part.querySelector("text") !== null;

/**
 * Draws the next position over the last, and moves only what changed: bets go into the pot, a card is burned, the
 * street's cards are dealt one after another, and hidden cards turn over. How long it takes, in milliseconds.
 */
export function draw(board: HTMLElement, svg: string, isStill: boolean): number {
  const before = isStill ? new Map<string, SVGGElement>() : partsOf(board);
  const own = (part?: Element) => part?.innerHTML.replace(/#[\w]+-(?=weave|chip)/g, "#") ?? "";
  board.innerHTML = svg;
  const after = partsOf(board);
  if (!before.size || before.size !== after.size) return 0;

  let ends = 0;
  const move = (part: SVGGElement, from: Keyframe[], delay = 0, duration = DEAL, fill: FillMode = "backwards") => {
    part.style.transformBox = "fill-box";
    part.style.transformOrigin = "center";
    ends = Math.max(ends, delay + duration);
    return part.animate(from, { delay, duration, easing: SOFT, fill });
  };
  /** What was there before, for as long as something takes its place. */
  const leave = (old: SVGGElement, over: SVGGElement, frames: Keyframe[], duration: number, delay = 0) => {
    over.before(old);
    void move(old, frames, delay, duration, "both").finished.then(() => old.remove(), () => {});
  };
  const pot = after.get("pot")!;
  const heart = middle(pot);
  const towards = (part: SVGGElement, to: { x: number; y: number }, scale: number) => {
    const at = middle(part);
    return `translate(${to.x - at.x}px,${to.y - at.y}px) scale(${scale})`;
  };
  const changed = [...after].filter(([name, part]) => own(part) !== own(before.get(name)));
  const isChanged = new Set(changed.map(([name]) => name));

  // The bets of the street go in first, and the cards come after them.
  let start = 0;
  for (const [name, part] of changed) {
    if (!name.endsWith("bet")) continue;
    const old = before.get(name)!;
    if (isCard(part)) move(part, [{ opacity: 0, transform: `translateY(${middle(part).y > heart.y ? 26 : -26}px)` }, { opacity: 1, transform: "none" }], 0, 260);
    else if (isCard(old)) {
      part.before(old);
      leave(old, part, [{ transform: "none", opacity: 1 }, { opacity: 1, offset: 0.7 }, { transform: towards(old, heart, 0.7), opacity: 0 }], 380);
      start = 300;
    }
  }
  if (isChanged.has("pot")) move(pot, [{ opacity: 0.2 }, { opacity: 1 }], start, 260);

  const burned = after.get("burn");
  const deck = burned && isCard(burned) ? middle(burned) : { x: heart.x + 150, y: heart.y - 40 };
  const deal = (part: SVGGElement, delay: number) => move(part, [{ transform: towards(part, deck, 0.45), opacity: 0 }, { opacity: 1, offset: 0.35 }, { transform: "none", opacity: 1 }], delay);
  if (burned && isChanged.has("burn") && isCard(burned)) {
    // Only the new card, the top one, moves. `translate` leaves the place it is drawn at, which is its `transform`, as it is.
    ends = Math.max(ends, start + 320);
    burned.lastElementChild!.animate([{ translate: "-34px -22px", opacity: 0 }, { translate: "none", opacity: 1 }], { delay: start, duration: 320, easing: SOFT, fill: "backwards" });
    start += 320;
  }
  for (const [name, part] of changed) {
    const old = before.get(name)!;
    if (name.startsWith("board") && isCard(part)) {
      leave(old, part, [{ opacity: 1 }, { opacity: 1 }], DEAL, start);
      deal(part, start);
      start += APART;
    } else if (name.endsWith("cards")) {
      const isFold = part.textContent === "Folded";
      if (isFold) {
        part.before(old);
        leave(old, part, [{ transform: "none", opacity: 1 }, { transform: towards(old, heart, 0.6), opacity: 0 }], 380);
        move(part, [{ opacity: 0 }, { opacity: 1 }], 250, 250);
      } else move(part, [{ transform: "scaleX(.05)", opacity: 0.4 }, { transform: "none", opacity: 1 }], start, 320);
    } else if (/^(?:street|action|board\d)$|turn$/.test(name)) move(part, [{ opacity: 0 }, { opacity: 1 }], 0, 200);
  }
  return ends;
}
