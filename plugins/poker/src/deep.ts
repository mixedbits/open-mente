import { button, made, row } from "./dom.ts";
import { spotAt } from "./spot.ts";
import { readTable } from "./table.ts";

/** Only an explicit click in standalone practice can start the larger tree. */
export function deepControl(
  analyze: ((data: unknown) => Promise<unknown>) | undefined,
  block: string,
  words: string,
  keep: (text: string) => void,
  stopQuick: () => void,
) {
  if (!analyze) return;
  const table = readTable(block);
  if (table.drill || table.hand.frames[0]!.seats.length !== 2) return;
  const spot = spotAt(table.hand, table.hand.frames.length - 1, true);
  if (!spot || spot.game !== "holdem" || spot.hand.includes("??") || spot.start.street !== 1 || spot.start.raises > 1) return;
  const [small, big] = spot.streets[0]!.words.map(move => Number(move.split(":p")[1]));
  if (!small || !big || small >= big || spot.streets[0]!.words.some(move => move.includes(":a"))) return;
  const note = made("small", "", "Up to two minutes. Uses several GB of memory.");
  note.setAttribute("role", "status");
  const run = button("Include river bets", async () => {
    stopQuick();
    run.disabled = true;
    note.textContent = "Solving through the river… You can keep playing.";
    const result = await analyze({ action: "solve", block, step: -1 }).catch(() => null);
    if (!run.isConnected) return;
    if (typeof result !== "string") {
      note.textContent = "No reliable result available for this spot.";
      run.disabled = false;
      return;
    }
    const full = words + " " + result;
    const current = words.split(" Last hands,")[0]! + " " + result;
    keep(full.length <= 2000 ? full : current.length <= 2000 ? current : words);
    note.textContent = result;
  });
  return row("quiet", run, note);
}
