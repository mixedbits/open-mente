import { MathAnswer } from "../MathAnswer.tsx";
import { MathText } from "../MathText.tsx";
import { PhoneDraft } from "../PhoneLink.tsx";
import { WorkedAnswer } from "../WorkedAnswer.tsx";
import { ChronologyInput } from "./ChronologyInput.tsx";
import { EquationInput } from "./EquationInput.tsx";
import { TYPE_HINT } from "./itemTypes.ts";
import type { ItemCardState } from "./useItemCard.ts";

function codeInput({ response, setResponse }: ItemCardState) {
  return (
    <textarea className="code-input" rows={Math.min(14, Math.max(5, response.split("\n").length + 1))} spellCheck={false} value={response} onChange={(e) => setResponse(e.target.value)} aria-label="Your code" />
  );
}

/** Who made the artwork, and when. */
function identifyInput({ artistGuess, setArtistGuess, yearGuess, setYearGuess }: ItemCardState) {
  return (
    <div className="identify-row">
      <input value={artistGuess} maxLength={200} placeholder="Artist" aria-label="Artist" autoComplete="off" onChange={(e) => setArtistGuess(e.target.value)} />
      <input value={yearGuess} inputMode="numeric" maxLength={5} placeholder="Year (about; −500 = 500 BCE)" aria-label="Year" autoComplete="off" onChange={(e) => setYearGuess(e.target.value.replace(/[^\d-]/g, ""))} />
    </div>
  );
}

/** A task done away from the page: what a strong attempt does, and the box for the work or the account of it. */
function taskInput({ item, response, setResponse }: ItemCardState) {
  return (
    <>
      {item.rubric && (
        <details className="brief" open>
          <summary>What a strong attempt does</summary>
          <ul className="rubric">{item.rubric.map((r) => <li key={r}>{r}</li>)}</ul>
        </details>
      )}
      <textarea
        rows={item.original ? 16 : 7}
        value={response}
        maxLength={item.original ? 20_000 : 6000}
        aria-label={item.original ? "Your work" : "Your answer"}
        placeholder={item.original ? "Write or paste your work here: the whole argument, up to a few pages" : item.submit === "work" ? "Paste your work here" : "Do the task, then describe what you did and how it went against each point above"}
        onChange={(e) => setResponse(e.target.value)}
      />
      {item.original && (
        <p className={`hint${response.length >= 19_000 ? " warn" : ""}`}>
          {response.length.toLocaleString()} of 20,000 characters. You hand it in once.
        </p>
      )}
    </>
  );
}

/** An essay, or a passage to revise: the brief, the box, and the word count. */
function essayInput({ item, response, setResponse, words, unchanged }: ItemCardState) {
  return (
    <>
      {item.type === "revise" && item.passage && <blockquote className="passage">{item.passage}</blockquote>}
      {item.rubric && !item.solution && (
        <details className="brief">
          <summary>What a good answer does</summary>
          <ul className="rubric">{item.rubric.map((r) => <li key={r}>{r}</li>)}</ul>
        </details>
      )}
      <textarea rows={8} value={response} maxLength={20000} placeholder={TYPE_HINT.essay} aria-label="Your answer" onChange={(e) => setResponse(e.target.value)} />
      <span className="hint">
        {words} words{item.minWords && item.maxWords ? ` · the brief asks for ${item.minWords}–${item.maxWords}` : ""}
        {unchanged ? " · edit the passage, then check" : ""}
      </span>
    </>
  );
}

function workedInput({ item, response, setResponse, busy, locked }: ItemCardState) {
  return (
    // As a check-in's problem (PW2): the steps and the answer in one box, graded on both.
    <WorkedAnswer
      rows={7}
      max={6000}
      value={response}
      onChange={setResponse}
      placeholder="Work it out: show your steps, then your answer"
      label="Your working and answer"
      disabled={busy || locked}
      above={!item.exam && <PhoneDraft k={`item:${item.id}`} current={response} onUse={setResponse} photoGradable />}
    />
  );
}

function choiceInput({ item, response, setResponse, choiceDone }: ItemCardState) {
  return (
    <div className="options" role="radiogroup" aria-label="Choose one">
      {(item.options ?? []).map((o, i) => {
        const revealed = item.correctIndex !== undefined;
        const state = revealed ? (i === item.correctIndex ? "right" : String(i) === response ? "wrong" : "") : "";
        return (
          <label key={i} className={`option ${String(i) === response ? "selected" : ""} ${state}`}>
            <input type="radio" name={`choice-${item.id}`} checked={String(i) === response} disabled={choiceDone} onChange={() => setResponse(String(i))} />
            <span className="dot" aria-hidden="true" />
            <span className="option-label"><MathText text={o} /></span>
          </label>
        );
      })}
    </div>
  );
}

/** A number or a formula, in the formula box. */
function mathAnswer({ item, response, setResponse, busy, locked, sameAsGiven, check }: ItemCardState) {
  return (
    <MathAnswer
      value={response}
      onChange={setResponse}
      onEnter={() => {
        if (response.trim() && !busy && !locked && !sameAsGiven) void check();
      }}
      placeholder={TYPE_HINT[item.type]}
      disabled={busy || locked}
    />
  );
}

/** In an exam (PW1): the working above the answer line. */
function workingAndAnswer(card: ItemCardState) {
  const { item, onAsk, working, setWorking, response, setResponse, busy, locked, check } = card;
  return (
    <div className="answer-with-working">
      <WorkedAnswer rows={5} value={working} onChange={setWorking} placeholder="Work it out: your steps (optional)" label="Your working" disabled={locked} />
      <div className="answer-line">
        <span className="answer-line-label" aria-hidden="true">Answer</span>
        {item.type === "quantity" ? (
          <input
            value={response}
            spellCheck={false}
            autoComplete="off"
            placeholder={TYPE_HINT.quantity}
            aria-label="Your answer"
            onChange={(e) => setResponse(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && response.trim() && !busy) void check();
            }}
          />
        ) : (
          mathAnswer(card)
        )}
      </div>
      {!item.exam && <span className="hint">Only the answer is checked, by code. Your working is kept with it{onAsk ? ", and the tutor sees it when you ask about this problem" : ""}.</span>}
    </div>
  );
}

function oneLineInput({ item, response, setResponse, busy, check }: ItemCardState) {
  return (
    <input
      value={response}
      spellCheck={false}
      autoComplete="off"
      placeholder={TYPE_HINT[item.type]}
      aria-label="Your answer"
      onChange={(e) => setResponse(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && response.trim() && !busy) void check();
      }}
    />
  );
}

/** Where the answer is written: each kind of problem has its own. */
export function answerInput(card: ItemCardState) {
  const { item, formulas, worked, withWorking, response, setResponse, order, setOrder, coefs, setCoefs, busy } = card;
  // On its figure, in the question itself.
  if (item.type === "figure") return null;
  if (item.type === "code") return codeInput(card);
  if (item.type === "identify") return identifyInput(card);
  if (item.type === "task") return taskInput(card);
  if (item.type === "analysis") {
    return <textarea rows={5} value={response} maxLength={6000} placeholder={TYPE_HINT.analysis} aria-label="Your answer" onChange={(e) => setResponse(e.target.value)} />;
  }
  if (item.type === "chronology") return <ChronologyInput events={item.events ?? []} order={order} onChange={setOrder} disabled={busy} />;
  if (item.type === "essay" || item.type === "revise") return essayInput(card);
  if (worked) return workedInput(card);
  if (item.type === "short" && formulas) {
    // As a check-in's question in science: the answer with its formulas, as it reads under the box.
    return <WorkedAnswer rows={4} max={4000} value={response} onChange={setResponse} placeholder={TYPE_HINT.short} label="Your answer" above={!item.exam && <PhoneDraft k={`item:${item.id}`} current={response} onUse={setResponse} />} />;
  }
  if (item.type === "short") {
    return <textarea rows={3} value={response} maxLength={4000} placeholder={TYPE_HINT.short} aria-label="Your answer" onChange={(e) => setResponse(e.target.value)} />;
  }
  if (item.type === "choice") return choiceInput(card);
  if (item.type === "equation") return <EquationInput item={item} value={coefs} onChange={setCoefs} disabled={busy} />;
  if (withWorking) return workingAndAnswer(card);
  if (item.type === "numeric" || item.type === "expression") return mathAnswer(card);
  return oneLineInput(card);
}

/** An answer drafted on the phone for this problem, to use here. */
export function phoneDraft({ item, formulas, worked, response, setResponse, order, setOrder }: ItemCardState) {
  if (item.type === "chronology") {
    return (
      <PhoneDraft
        k={`item:${item.id}`}
        current={order.join(",")}
        onUse={(t) => setOrder(t.split(",").map(Number))}
        describe={(t) => t.split(",").map((i, k) => `${k + 1}. ${item.events?.[Number(i)] ?? "?"}`).join("\n")}
      />
    );
  }
  if (item.type === "choice") {
    return <PhoneDraft k={`item:${item.id}`} current={response} onUse={setResponse} describe={(t) => item.options?.[Number(t)] ?? t} />;
  }
  if (worked || (item.type === "short" && formulas)) return null;
  // A photo of the work, read, goes into the working; a typed answer from the phone, into the answer line.
  return <PhoneDraft k={`item:${item.id}`} current={response} onUse={setResponse} />;
}
