import { readFileSync } from "node:fs";

/** A small plugin for the tests: draws `text: …` as a picture, and fails when the text says how. */
const request = JSON.parse(readFileSync(0, "utf8"));
const said = request.method === "read" ? /^\s*text\s*:\s*(.+?)\s*$/m.exec(request.text)?.[1] : request.description?.text;
const answers = {
  ask: () => (request.data === "crash" ? process.exit(1) : { asked: request.data }),
  read: () => (said === "unreadable" ? null : { text: said ?? "" }),
  still: () => {
    if (said === "crash") process.exit(1);
    if (said === "markup") return { svg: "<script>alert(1)</script>", words: "x" };
    if (said === "large") return { svg: `<svg ${"a".repeat(61_000)}`, words: "x" };
    if (said === "half") return { svg: `<svg xmlns="http://www.w3.org/2000/svg"><path`, words: "x" };
    if (said === "nameless") return { svg: "<svg viewBox=\"0 0 1 1\"></svg>", words: "x" };
    if (said === "surrogate") return { svg: `<svg xmlns="http://www.w3.org/2000/svg"><text>\ud800</text></svg>`, words: "x" };
    if (said === "wordless") return { svg: "<svg />", words: " " };
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>`, words: `A board with ${said}.` };
  },
};
console.log(JSON.stringify({ id: request.id, result: answers[request.method]() }));
