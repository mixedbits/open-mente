/**
 * Draws every example in `examples/` in both themes and saves each as a PNG at twice the size
 * (`node scripts/shots.ts [outDir] [filter]`), plus a few at phone width, so the look can be judged by eye. Prints
 * each example's notes. Not shipped.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openShooter } from "./png.ts";

const examples = new URL("../examples/", import.meta.url).pathname;
const outDir = process.argv[2] ?? "/tmp/engine-shots/u";
const filter = process.argv[3] ?? "";
/** Examples also drawn as a phone would show them. */
const PHONE = ["figure-01-neuron", "figure-06-water-cycle", "system-design", "chart-bar"];
mkdirSync(outDir, { recursive: true });

const shooter = await openShooter();
for (const file of readdirSync(examples).sort()) {
  if (!file.endsWith(".json") || !file.includes(filter)) continue;
  const name = file.replace(/\.json$/, "");
  const text = readFileSync(join(examples, file), "utf8");
  for (const theme of ["light", "dark"] as const) {
    const shot = await shooter.shoot(text, { theme, out: join(outDir, `${name}-${theme}.png`) });
    if (!shot.result.ok) {
      console.log(`${name}: ${shot.result.errors.join(" ")}`);
      continue;
    }
    writeFileSync(join(outDir, `${name}-${theme}.svg`), shot.result.svg);
    if (theme === "light") for (const note of shot.result.notes) console.log(`${name}: ${note}`);
  }
  if (PHONE.includes(name)) await shooter.shoot(text, { width: 390, out: join(outDir, `${name}-phone.png`) });
}
await shooter.close();
