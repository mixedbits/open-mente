import { highlighted } from "./highlight.ts";
import { Unreadable } from "./block.ts";
import { tryIt, type Flaw } from "./flaws.ts";
import { answered, cardOf, interviewWords, isDone, nameOfCard, newRound, onward, optionsOf, practiceIn, results, rightOf, type Practice } from "./interview.ts";
import type { Problem } from "./problems.ts";
import { style } from "./style.ts";

function made<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = ""): HTMLElementTagNameMap[K] {
  return Object.assign(document.createElement(tag), { textContent: text, className });
}
const button = (text: string, act: () => void, className = "") => Object.assign(made("button", text, className), { type: "button", onclick: act });

/** Draws interview practice: a card at a time. `back` leads to what it was opened from. */
export function showInterview(root: HTMLElement, { dark, graded, kept, keep, back }: { dark: boolean; graded: boolean; kept: unknown; keep(state: Practice, words: string): void; back?: (() => void) | undefined }): { close(): void; remember(): void } {
  let practice = practiceIn(kept);
  root.innerHTML = `<style>${style(dark)}</style><main class="interview"><header><h1>Interview practice</h1><p class="chips"></p></header><div class="card"></div></main>`;
  const find = (at: string) => root.querySelector<HTMLElement>(at)!;
  const card = find(".card");
  if (graded) {
    card.append(made("p", "This opens outside of a question that is graded.", "say"));
    return { close() {}, remember() {} };
  }
  const remember = () => keep(practice, interviewWords(practice));
  const go = (next: Practice) => {
    practice = next;
    place();
    draw();
    remember();
  };
  const next = () => {
    go(onward(practice));
    find(".ask").focus({ preventScroll: true });
  };
  const leave = () => (back ? [button("Back to the steps", back, "quiet")] : []);
  const foot = (...buttons: HTMLElement[]) => {
    const element = made("div", "", "sim-controls options");
    element.append(...buttons);
    return element;
  };
  const heading = (text: string) => Object.assign(made("p", text, "ask"), { tabIndex: -1 });
  const reply = () => {
    const element = made("div", "", "reply");
    element.setAttribute("role", "status");
    const said = made("p");
    element.append(said);
    const say = (text: string, as = "") => { said.textContent = text; said.className = as; };
    /** Room for the longest of what will be said, so that what is pressed stays where it is. */
    const makeRoom = (all: string[]) => {
      const [now, as] = [said.textContent!, said.className];
      element.style.minHeight = "";
      element.style.minHeight = `${Math.max(...all.map((text) => (say(text), element.offsetHeight)))}px`;
      say(now, as);
    };
    return { element, say, makeRoom };
  };
  let measure = () => {};

  function showProblem(problem: Problem) {
    const { say, sizes, clue, why, costWhy } = problem;
    const talk = reply();
    const foots = foot(button("Next card", next, "sim-play go"), ...leave());
    const asks = ["Which pattern fits?", `What does it cost, for ${sizes}?`];
    const trays = asks.map((ask, question) => {
      const group = made("div", "", "tray");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", ask);
      const buttons = optionsOf(problem, question).map((option) => button(option, () => {
        if (question !== practice.done || practice.tried.includes(option)) return;
        const isRight = option === rightOf(problem, question);
        go(answered(practice, isRight, option));
        if (!isRight) talk.say(`${option} isn't it. ${question === 0 ? clue : "Count how often each thing is looked at, and what each look takes."}`, "bad");
        // What was pressed can't be pressed again: the keyboard goes on to what can.
        if (isDone(practice)) foots.querySelector("button")!.focus({ preventScroll: true });
        else if (isRight) heads[1]!.focus({ preventScroll: true });
      }));
      group.append(...buttons);
      return { group, buttons };
    });
    const heads = asks.map(heading);
    const right = [`${problem.patterns[0]}. ${why}`, `${problem.costs[0]}. ${costWhy}`];
    draw = () => {
      trays.forEach(({ group, buttons }, question) => {
        group.toggleAttribute("inert", question > practice.done);
        buttons.forEach((each) => {
          const isRight = question < practice.done && each.textContent === rightOf(problem, question);
          const isTried = question === practice.done && practice.tried.includes(each.textContent!);
          each.classList.toggle("right", isRight);
          each.classList.toggle("wrong", isTried);
          each.setAttribute("aria-disabled", String(question !== practice.done || isTried));
          each.setAttribute("aria-label", `${each.textContent}${isRight ? ", right" : isTried ? ", not this one" : ""}`);
        });
      });
      talk.say(practice.done ? right[practice.done - 1]! : "");
      foots.querySelector("button")!.disabled = !isDone(practice);
    };
    card.append(made("p", say, "problem"), heads[0]!, trays[0]!.group, heads[1]!, trays[1]!.group, talk.element, foots);
    measure = () => talk.makeRoom([...right, ...optionsOf(problem, 0).map((option) => `${option} isn't it. ${clue}`)]);
  }

  function showFlaw(flaw: Flaw) {
    const talk = reply();
    const figure = made("figure");
    const pre = Object.assign(made("pre"), { tabIndex: 0 });
    pre.setAttribute("aria-label", "The code");
    const code = made("code");
    code.append(...flaw.code.split("\n").map((line) => { const each = made("span"); each.append(...highlighted(line)); return each; }));
    pre.append(code);
    figure.append(made("figcaption", "Python"), pre);
    const given = practice.input.length ? practice.input : flaw.works;
    const fields = flaw.fields.map(({ name }, i) => {
      const label = made("label", name, "field");
      const input = Object.assign(made("input"), { type: "text", value: given[i] ?? "", maxLength: 80, autocomplete: "off", spellcheck: false });
      input.setAttribute("autocapitalize", "off");
      input.onkeydown = (event) => {
        if (event.key !== "Enter") return;
        // Or the same press would go on to "Next card", which has the focus by then.
        event.preventDefault();
        run();
      };
      label.append(input);
      return { label, input };
    });
    const table = made("dl");
    const row = (name: string) => { const value = Object.assign(made("dd"), { tabIndex: 0 }); table.append(made("dt", name), value); return value; };
    const [should, gives] = [row(flaw.slow ? "Make it take" : "It should give"), row(flaw.slow ? "It takes" : "It gives")];
    const broken = `${flaw.slow ? "That is slow enough." : "That breaks it."} ${flaw.why}`;
    /** What the code does with what is typed: null when it can't be read. */
    const judge = (texts: string[]) => {
      try {
        const outcome = tryIt(flaw, texts);
        should.textContent = outcome.should;
        gives.textContent = outcome.gives;
        talk.say(outcome.isBroken ? broken : flaw.slow ? "Not slow enough yet." : "It is right for this one.", outcome.isBroken ? "" : "plain");
        return outcome;
      } catch (error) {
        if (!(error instanceof Unreadable)) throw error;
        should.textContent = gives.textContent = "–";
        talk.say(error.message, "bad");
        return null;
      }
    };
    const run = () => {
      const input = fields.map(({ input }) => input.value.trim());
      const outcome = judge(input);
      // Once it is broken, more may be tried: what broke it is what is kept.
      if (!outcome || isDone(practice)) return;
      // Looking for it isn't being wrong: any number of inputs may be tried.
      const isFound = outcome.isBroken;
      go(isFound ? answered({ ...practice, input }, true, "") : { ...practice, input });
      if (isFound) foots.querySelector("button")!.focus({ preventScroll: true });
    };
    const hint = button("Hint", () => { go({ ...practice, isHelped: true }); talk.say(flaw.hint, "plain"); }, "quiet");
    const reveal = button("Show me one", () => {
      practice = { ...practice, isHelped: true };
      fields.forEach(({ input }, i) => (input.value = flaw.breaks[i]!));
      run();
    }, "quiet");
    const foots = foot(button("Next card", next, "sim-play go"), ...leave());
    draw = () => {
      hint.disabled = reveal.disabled = isDone(practice);
      foots.querySelector("button")!.disabled = !isDone(practice);
    };
    const side = made("div", "", "run");
    const inputs = made("div", "", "fields");
    inputs.append(...fields.map(({ label }) => label));
    side.append(heading(flaw.slow ? `Find an input that takes ${flaw.slow.from} or more ${flaw.slow.what}.` : "Find an input it gets wrong."), inputs, foot(button("Try it", run), hint, reveal), table, talk.element, foots);
    const both = made("div", "", "both");
    both.append(side, figure);
    card.append(made("p", flaw.say, "problem"), both);
    measure = () => talk.makeRoom([broken, flaw.hint, "Going round one of these circles costs less each time, so there is no least cost. Try another."]);
    should.textContent = gives.textContent = "–";
    if (practice.input.length) judge(practice.input);
  }

  function showEnd() {
    const all = results(practice);
    const list = made("ul", "", "ends");
    list.append(...all.map(({ id, isRight }) => {
      const each = made("li", nameOfCard(id));
      each.prepend(made("b", isRight ? "Unaided" : "With help", isRight ? "right" : "wrong"));
      return each;
    }));
    draw = () => {};
    measure = () => {};
    card.append(heading(`${all.filter(({ isRight }) => isRight).length} of ${all.length} without help.`), list, made("p", "Cards you haven't met come first, then those that took help."), foot(button("Another round", () => { go(newRound(practice.met)); find(".ask").focus({ preventScroll: true }); }, "sim-play go"), ...leave()));
  }

  let shown = "";
  /** Puts the card that is due on the page, once; the card itself replaces this to show how it stands. */
  let draw = () => {};
  const place = () => {
    const now = `${practice.round.join()} ${practice.at}`;
    if (now === shown) return;
    shown = now;
    card.replaceChildren();
    const isEnd = practice.at >= practice.round.length;
    find(".chips").replaceChildren(made("span", isEnd ? "Round done" : `Card ${practice.at + 1} of ${practice.round.length}`));
    if (isEnd) return showEnd();
    const due = cardOf(practice.round[practice.at]!);
    if ("problem" in due) showProblem(due.problem);
    else showFlaw(due.flaw);
    measure();
  };
  place();
  draw();
  let width = card.clientWidth;
  const watch = new ResizeObserver(() => {
    if (card.clientWidth === width) return;
    width = card.clientWidth;
    measure();
  });
  watch.observe(card);
  return { close: () => watch.disconnect(), remember };
}
