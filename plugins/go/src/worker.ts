import { readFileSync } from "node:fs";
import { answer } from "./answer.ts";
import type { PluginRequest as Request } from "@openmente/plugin-sdk";

/** The plugin's program: one request on its input, one reply on its output. */
// Its clock starts with it, so the time it took to start is counted.
const request = JSON.parse(readFileSync(0, "utf8")) as Request & { id: number };
let reply: object;
try {
  reply = { id: request.id, result: await answer(request) };
} catch (error) {
  reply = { id: request.id, error: String((error as Error).message).slice(0, 200) };
}
process.stdout.write(`${JSON.stringify(reply)}\n`);
