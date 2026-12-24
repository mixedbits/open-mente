import { readFileSync } from "node:fs";

/** A small plugin for the tests that sets exercises: name the square, as many as are asked for. */
const request = JSON.parse(readFileSync(0, "utf8"));
const block = (n) => `kind: chess.board\ntitle: Square ${n}`;
const one = (n) => ({ ask: `Find square ${n}.`, block: block(n), key: { secret: n }, answer: `sq${n}`, solution: `It is number ${n}.`, solved: `${block(n)}\nshown`, hints: ["Count."], difficulty: request.difficulty });
const answers = {
  exercises: () => {
    const found = Array.from({ length: 40 }, (_, n) => one(n)).filter(({ block: own }) => !request.avoid.includes(own)).slice(0, request.count);
    // One that isn't as it should be: another plugin's figure.
    return [{ ...one(99), block: "kind: go.board" }, ...found];
  },
  grade: () => {
    if (request.answer === "crash") process.exit(1);
    const right = request.answer === `sq${request.description.secret}`;
    return { score: right ? 1 : 0, feedback: right ? "Yes." : `Not ${request.answer}.` };
  },
  read: () => ({ text: request.text }),
  still: () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', words: "A board." }),
};
console.log(JSON.stringify({ id: request.id, result: answers[request.method]() }));
