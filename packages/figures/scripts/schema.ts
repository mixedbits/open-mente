/**
 * Writes `schema/figure.v1.schema.json` from the format's tables (`node scripts/schema.ts`): the JSON Schema of a
 * spec as a file, for anything that wants it without running the engine. Run it after a change to `src/format.ts`
 * or `src/schema.ts`; a test fails if the file and the engine drift apart.
 */
import { writeFileSync } from "node:fs";
import { FIGURE_SCHEMA } from "../src/schema.ts";

const text = JSON.stringify(FIGURE_SCHEMA, null, 2) + "\n";
writeFileSync(new URL("../schema/figure.v1.schema.json", import.meta.url), text);
const definitions = Object.keys(FIGURE_SCHEMA["$defs"] as object).length;
console.log(`figure.v1.schema.json: ${text.length} characters, ${definitions} definitions`);
