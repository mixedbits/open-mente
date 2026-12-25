import { BET_RULE, inLine, PLAYS, SIMPLE_RULES, type Level } from "./levels.ts";
import { chart, UPS } from "./strategy.ts";

export function made<K extends keyof HTMLElementTagNameMap>(name: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(name);
  element.className = className;
  element.textContent = text;
  return element;
}

const PARTS = ["Hard totals", "With an ace", "Pairs"];
const partOf = (row: string) => (row.includes(",") ? 2 : row.startsWith("soft") ? 1 : 0);
const LEGEND = [["H", "hit"], ["S", "stand"], ["D", "double, or hit when you can't"], ["Ds", "double, or stand"], ["P", "split"], ["R", "surrender, or hit"]] as const;
const card = (rank: string) => rank.replace("T", "10");
function rowName(row: string): string {
  if (row === "hard 8") return "5–8";
  if (row === "hard 17") return "17+";
  if (row.startsWith("soft")) return "A," + (Number(row.slice(5)) - 11);
  return card(row.replace("hard ", "")).replace(",T", ",10");
}
/** The square of the chart that a kind of hand ("hard 16+ v T") is in. */
export function squareOf(spot: string): string {
  const [hand, up] = spot.replace("+", "").split(" v ") as [string, string];
  const [, total] = /^hard (\d+)$/.exec(hand) ?? [];
  return (total ? "hard " + Math.min(17, Math.max(8, Number(total))) : hand) + " v " + up;
}

/** Basic strategy, a square for each hand and dealer's card. `at`: the kind of hand to show. `missed`: those the learner still gets wrong. */
export function strategyChart(at: string | undefined, missed: string[]): HTMLElement {
  const whole = made("div", "bj-chart");
  const here = at && squareOf(at);
  const owed = new Set(missed.map(squareOf));
  const tables = made("div", "parts");
  PARTS.forEach((name, part) => {
    const table = made("table");
    table.createCaption().textContent = name;
    const corner = Object.assign(made("th", "", "You"), { scope: "col" });
    table.createTHead().insertRow().append(corner, ...UPS.map((up) => Object.assign(made("th", "", card(up)), { scope: "col" })));
    const body = table.createTBody();
    for (const { row, moves } of chart().filter((each) => partOf(each.row) === part)) {
      body.insertRow().append(Object.assign(made("th", "", rowName(row)), { scope: "row" }), ...moves.map((move, i) => {
        const square = row + " v " + UPS[i];
        const cell = made("td", move.toLowerCase() + (square === here ? " here" : "") + (owed.has(square) ? " missed" : ""), move);
        if (square === here) cell.append(made("span", "unseen", " this hand"));
        if (owed.has(square)) cell.append(made("span", "unseen", " still missed"));
        return cell;
      }));
    }
    tables.append(table);
  });
  const legend = made("div", "legend");
  for (const [move, says] of LEGEND) {
    const item = made("span");
    item.append(made("b", move.toLowerCase(), move), " " + says);
    legend.append(item);
  }
  if (here) legend.append(made("span", "", "Outlined: this hand"));
  if (owed.size) legend.append(made("span", "", "Dot: one you still miss"));
  whole.append(made("p", "", "Your hand down the side, the dealer's card along the top."), tables, legend);
  return whole;
}

/** What a learner's level says, beside the chart. */
export function levelGuide(level: Level): HTMLElement {
  const whole = made("div", "bj-level");
  if (level === "simple") {
    const rules = made("ol");
    rules.append(...SIMPLE_RULES.map((rule) => made("li", "", rule)));
    whole.append(made("p", "", "The first rule that fits is the one. They give away about half a chip in every hundred bet against the chart below."), rules);
    return whole;
  }
  const plays = made("div", "plays");
  plays.append(...PLAYS.map((play) => made("span", "", inLine(play))));
  whole.append(
    made("p", "", "Divide the running count by the decks left for the true count. It changes these moves; all others are the chart's. At 0 the chart goes. Drawn: on three cards or more, or after a split."),
    plays,
    made("p", "", BET_RULE + " Where insurance is offered, take it from +3."),
  );
  return whole;
}

const chips = (n: number) => (n < -0.05 ? "−" : n > 0.05 ? "+" : "") + Math.abs(n).toFixed(1);
/** What each move open at a decision comes to on average, in chips, with the one that was made marked. */
export function worthBars(all: { action: string; value: number }[], bet: number, action: string): HTMLElement {
  const low = Math.min(0, ...all.map((each) => each.value));
  const span = Math.max(0, ...all.map((each) => each.value)) - low || 1;
  const list = made("div", "bj-worth");
  list.append(made("p", "", "Each move, on average, in chips"));
  all.forEach(({ action: move, value }, i) => {
    const row = made("div", (i === 0 ? "best" : "") + (move === action ? " made" : ""));
    const bar = made("i");
    bar.style.left = ((Math.min(0, value) - low) / span) * 100 + "%";
    bar.style.width = (Math.abs(value) / span) * 100 + "%";
    const track = made("div", "track");
    track.style.setProperty("--zero", (-low / span) * 100 + "%");
    track.append(bar);
    row.append(made("span", "", move[0]!.toUpperCase() + move.slice(1) + (move === action ? " (you)" : "")), track, made("span", "value", chips(value * bet)));
    list.append(row);
  });
  // An ace and a two against a five: see `returns`.
  if (all.some((each) => each.value > all[0]!.value)) list.append(made("p", "", "Too close to call by these sums: the published strategy says " + all[0]!.action + "."));
  return list;
}
