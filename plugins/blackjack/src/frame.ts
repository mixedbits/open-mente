import type { practice, Session } from "./practice.ts";
import { actions } from "./rules.ts";
import { cardsOnly, draw, table, visibleBlock } from "./table.ts";
import { describe, net } from "./rules.ts";
interface Shown {
  block: string;
  dark: boolean;
  graded: boolean;
  started?: boolean;
  answer?: { given: string | null; isOpen: boolean } | null;
  kept: unknown;
}
declare const openmente: {
  give(text: string): void;
  ask(data: unknown): Promise<unknown>;
  keep(state: unknown, words: string): void;
  onShow(fn: (root: HTMLElement, shown: Shown) => void): void;
};

openmente.onShow((root, shown) => {
  const t = table(shown.block);
  const kept = (shown.kept as { index?: number })?.index;
  let index = typeof kept === "number" && Number.isInteger(kept) && kept >= 0 && kept < t.frames.length ? kept : 0;
  root.innerHTML = `<style>
  main{max-width:480px;margin:auto;text-align:center;font:14px/1.45 system-ui;color:${shown.dark ? "#edf5fc" : "#1e3443"};color-scheme:${shown.dark ? "dark" : "light"}}
  svg{display:block;width:100%;height:auto}
  nav,section{display:flex;justify-content:center;align-items:center;gap:6px;flex-wrap:wrap;margin-block:10px}
  button,select,input{font:inherit;color:inherit;background:transparent;border:1px solid #81989499;border-radius:9px;padding:7px 12px;min-height:38px;cursor:pointer}
  button:hover{background:#57b99824}button:disabled{opacity:.4;cursor:default}
  output{display:block;min-height:3em} [hidden]{display:none}
  </style><main><div></div><nav></nav><section></section><output aria-live="polite"></output></main>`;
  const board = root.querySelector("div")!,
    nav = root.querySelector("nav")!,
    message = root.querySelector("output")!;
  if (shown.graded || shown.answer || t.question) {
    board.innerHTML = cardsOnly(t, t.frames.length - 1, shown.dark).svg;
    nav.hidden = message.hidden = true;
    if (!t.question || (shown.graded && !shown.answer)) return;
    const panel = root.querySelector("section")!;
    const label = t.question === "action" ? "Choose a move" : t.question === "count" ? "Hi-Lo from zero" : "Player total";
    const el = t.question === "action" ? document.createElement("select") : document.createElement("input");
    if (el instanceof HTMLSelectElement) {
      el.add(new Option(label, ""));
      for (const choice of actions(t.frames.at(-1)!)) el.add(new Option(choice, choice));
    } else {
      el.placeholder = label;
      el.maxLength = 4;
      el.size = 14;
    }
    el.setAttribute("aria-label", label);
    el.value = shown.answer?.given ?? "";
    panel.append(el);
    if (shown.answer) {
      el.disabled = !shown.answer.isOpen;
      el.oninput = () => {
        if (shown.answer?.isOpen) openmente.give(el.value);
      };
    } else {
      message.hidden = false;
      message.textContent =
        t.question === "action"
          ? "Use basic strategy with independent draws, no peek, early surrender and dealer standing on all 17s."
          : label;
      const check = button(panel, "Check", async () => {
        if (check.disabled) return;
        check.disabled = el.disabled = true;
        try {
          const result = (await openmente.ask({ question: shown.block, given: el.value })) as {
            score: number;
            feedback: string;
          } | null;
          message.textContent = !result
            ? "Enter a valid answer."
            : result.score
              ? "Correct. " + result.feedback
              : "Try again.";
        } catch (error) {
          message.textContent = (error as Error).message;
        } finally {
          el.disabled = check.disabled = false;
        }
      });
      el.onkeydown = (e) => {
        if (e.key === "Enter" && el instanceof HTMLInputElement) check.click();
      };
    }
    return;
  }
  if (t.frames.at(-1)!.hands.length > 1) board.style.aspectRatio = "480 / 606";
  function button(parent: HTMLElement, label: string, action: () => void) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.onclick = action;
    parent.append(el);
    return el;
  }
  const back = button(nav, "Back", () => {
    index--;
    update();
  });
  const next = button(nav, "Next", () => {
    index++;
    update();
  });
  const replay = button(nav, "Replay", () => {
    index = 0;
    update();
  });
  const progress = document.createElement("span");
  nav.append(progress);
  const controls = root.querySelector("section")!;
  let game: Session | undefined,
    busy = false;
  const branch = button(nav, "Play from here", () => void request("branch"));
  const lesson = button(controls, "Return to lesson", () => {
    game = undefined;
    update();
  });
  const hints = button(controls, "Show hints", () => void request("hints"));
  const decisions = ["hit", "stand", "double", "split", "surrender", "next"].map((action) => {
    const label = action === "next" ? "Next hand" : action[0]!.toUpperCase() + action.slice(1);
    return { action, el: button(controls, label, () => void request(action)) };
  });
  const fresh = button(controls, "New shoe", () => void request("deal"));
  const retry = button(controls, "Retry", () => void request(game ? "resume" : "deal"));
  async function request(action: string) {
    if (busy) return;
    busy = true;
    const disabled = Array.from(root.querySelectorAll("button")).filter((b) => !b.disabled);
    for (const b of disabled) b.disabled = true;
    try {
      const reply = (await openmente.ask({
        action,
        ...(game ? { state: game } : {}),
        ...(action === "branch" ? { block: visibleBlock(t, index) } : {}),
      })) as ReturnType<typeof practice> | null;
      if (!reply) throw Error("This hand is unavailable.");
      const live = table(reply.game.block),
        frame = live.frames.at(-1)!;
      game = reply.game;
      const text =
        describe(frame) + " Shoe count " + reply.running + ". Blackjack[" + game.block.replaceAll("\n", "|") + "]";
      openmente.keep({ game, index }, text);
      nav.hidden = true;
      controls.hidden = false;
      retry.hidden = fresh.hidden = true;
      hints.hidden = false;
      board.style.aspectRatio = "480 / 606";
      board.innerHTML = draw(live, live.frames.length - 1, shown.dark);
      board.setAttribute("aria-label", describe(frame));
      lesson.hidden = !!shown.started;
      hints.textContent = game.hints ? "Hide hints" : "Show hints";
      const allowed = actions(frame);
      for (const { action, el } of decisions) el.hidden = action === "next" ? !!allowed.length : !allowed.includes(action);
      const active = frame.hands.findIndex((h) => !h.done);
      message.textContent =
        (active >= 0
          ? (frame.hands.length === 2 ? "Hand " + (active + 1) + " · " : "") + "Choose a move."
          : "Net " + frame.hands.reduce((sum, h) => sum + net(frame, h)!, 0) + " chips.") +
        (game.hints ? " Hi-Lo " + reply.running + (reply.hint ? " · Try " + reply.hint : "") : "");
    } catch (error) {
      message.textContent = (error as Error).message;
      if (action === "deal" || action === "resume") {
        nav.hidden = true;
        controls.hidden = false;
        for (const b of controls.querySelectorAll("button")) b.hidden = b !== retry;
        lesson.hidden = !!shown.started;
        fresh.hidden = !shown.started || !game;
      }
    } finally {
      busy = false;
      for (const b of disabled) b.disabled = false;
    }
  }
  function update(save = true) {
    const frame = t.frames[index]!;
    board.innerHTML = draw(t, index, shown.dark);
    controls.hidden = true;
    branch.hidden = actions(frame).length === 0;
    nav.hidden = t.frames.length === 1 && branch.hidden;
    back.hidden = next.hidden = progress.hidden = t.frames.length === 1;
    replay.hidden = t.frames.length === 1;
    back.disabled = index === 0;
    next.disabled = index === t.frames.length - 1;
    progress.textContent = index + 1 + " / " + t.frames.length;
    const results = frame.hands.map((h) => net(frame, h));
    message.textContent =
      results.every((n) => n !== null) && !shown.graded
        ? frame.action + " · Net " + results.reduce((a, b) => a + b, 0) + " chips"
        : frame.action;
    if (save)
      openmente.keep({ index }, describe(frame) + " Blackjack[" + visibleBlock(t, index).replaceAll("\n", "|") + "]");
    board.setAttribute("aria-label", describe(frame));
  }
  const saved = (shown.kept as { game?: Session })?.game;
  if (saved || shown.started) {
    game = saved;
    nav.hidden = controls.hidden = true;
    message.textContent = "Dealing…";
    void request(saved ? "resume" : "deal");
  } else update(false);
});
