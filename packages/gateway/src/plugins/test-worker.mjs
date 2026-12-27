import { readFileSync } from "node:fs";

const request = JSON.parse(readFileSync(0, "utf8"));
let result;
switch (request.method) {
  case "ask":
    if (request.data === "long") await new Promise((resolve) => setTimeout(resolve, 6300));
    result = request.extended ?? false;
    break;
  case "facts":
    result = { facts: "A point has two coordinates.", process: process.pid, environment: Object.keys(process.env) };
    break;
  case "tool":
    result = { count: request.args.x };
    break;
  case "read":
    result = { title: "Fixture plane", point: { x: 2, y: 3 } };
    break;
  case "grade":
    result = { correct: request.answer?.x === 2 && request.answer?.y === 3 };
    break;
  case "check":
    if (request.text === "slow") await new Promise((resolve) => setTimeout(resolve, 30_000));
    result = request.text === "oversize" ? "a".repeat(70000) : { notes: [] };
    break;
  default:
    result = null;
}
console.log(JSON.stringify({ id: request.id, result }));
