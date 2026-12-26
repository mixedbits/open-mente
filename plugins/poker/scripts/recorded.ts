/**
 * Plays recorded hands through the builder's rules, and compares whose turn it was and what each player had at the end:
 *   git clone --depth 1 https://github.com/uoftcprg/phh-dataset && node scripts/recorded.ts phh-dataset/data/pluribus
 * They are the 10,000 hands Pluribus played with professionals, six at a table.
 */
import { globSync, readFileSync } from "node:fs";
import { play, rowsOf, type Draft } from "../src/build.ts";
import { readTable } from "../src/table.ts";

const files = globSync(`${process.argv[2]}/**/*.phh`);
let [shown, sides, long] = [0, 0, 0];
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const list = (key: string) => JSON.parse(new RegExp(`^${key} = (\\[[^\\]]*\\])`, "m").exec(text)![1]!.replaceAll("'", '"'));
  const stacks: number[] = list("starting_stacks");
  const count = stacks.length;
  // The last player there has the button, who is the first here.
  const seatOf = (player: string) => Number(player.slice(1)) % count;
  const inOrder = (all: number[]) => all.map((_, seat) => all[(seat + count - 1) % count]!);
  const [small, big] = list("blinds_or_straddles");
  const draft: Draft = { title: "", game: "holdem", seats: inOrder(stacks).map((stack, i) => ({ name: `P${i}`, stack })), blinds: [small, big], ante: 0, log: [] };
  for (const action of list("actions") as string[]) {
    const [who = "", does, what = "", cards = ""] = action.split(" ");
    if (who === "d" && does === "dh") draft.seats[seatOf(what)]!.cards = cards;
    else if (who === "d") draft.log.push("=" + what);
    else if (does !== "sm") {
      const { next } = play(draft);
      if (next.does !== "move" || next.seat !== seatOf(who)) throw Error(`${file}: ${action}, but next is ${JSON.stringify(next)}`);
      draft.log.push(does === "f" ? "f" : does === "cc" ? (next.call ? "c" : "k") : "r" + what);
    }
  }
  const { next, stacks: ended, log, isShown, awards } = play(draft);
  const finished = inOrder(list("finishing_stacks"));
  // Pots there are split to the half chip.
  if (next.does !== "done" || log.length !== draft.log.length || ended.some((n, i) => Math.abs(n - finished[i]!) > 1)) throw Error(`${file}: ${ended} and not ${finished}, ${JSON.stringify(next)}, ${log} of ${draft.log}`);
  shown += Number(isShown);
  sides += Number(isShown && awards.length > 1);
  const { rows, out } = rowsOf(draft);
  long += Number(out > 0);
  const table = readTable("kind: poker.table\n" + rows.join("\n"));
  const last = table.drill ? undefined : table.hand.frames.at(-1)!;
  if (!last || last.pot || last.seats.some(({ id, stack }) => stack !== ended[Number(id.slice(1))])) throw Error(`${file}: its table ends otherwise.`);
}
console.log(`${files.length} hands end as recorded: ${shown} shown down, ${sides} of them with several awards, ${long} without those who only folded.`);
