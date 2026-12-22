import { readFileSync } from "node:fs";
import { answer, type Request } from "./answer.ts";

/** The plugin's program: one request on its input, one reply on its output. */
const request = JSON.parse(readFileSync(0, "utf8")) as Request & { id: number };
let reply: object;
try {
  reply = { id: request.id, result: answer(request) };
} catch (error) {
  reply = { id: request.id, error: String((error as Error).message).slice(0, 200) };
}
process.stdout.write(`${JSON.stringify(reply)}\n`);
