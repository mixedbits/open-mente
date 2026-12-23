import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import { ActionCost, costText, noPriceNote } from "./CostEstimate.tsx";
import { InProgressWarning } from "./InProgressWarning.tsx";
import type { Detection, ModelOption, ProviderSummary, SetupState } from "./api.ts";
import { appLink } from "./links.ts";

type TestState =
  | { kind: "idle" }
  | { kind: "running"; text: string; thinking?: boolean }
  | { kind: "ok"; text: string; ms: number }
  | { kind: "error"; text: string; message: string };

type Costs = Awaited<ReturnType<typeof api.testEstimate>>;

interface Props {
  state: SetupState;
  onSaved: (state: SetupState) => void;
  /** A connection that worked was kept (its key, address): what is connected now. */
  onKept: (state: SetupState) => void;
  onCancel?: () => void;
}

/**
 * Onboarding: choose the AI. For someone who has never had an API key as much as for who has: online or on this computer,
 * what each model costs, how to get a key, and one button that tries the model and goes on.
 */
export function ConnectModel({ state, onSaved, onKept, onCancel }: Props) {
  const [detected, setDetected] = useState<Detection[] | null>(null);
  const [providerId, setProviderId] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [keepAlive, setKeepAlive] = useState("");
  const [thinking, setThinking] = useState(true);
  const [models, setModels] = useState<ModelOption[] | null>(null);
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState<"models" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<TestState>({ kind: "idle" });
  const [kept, setKept] = useState(false);
  // What trying each model costs (every button that calls a model shows its cost), and what learning with it does: of the
  // one picked, and of those we suggest, to compare.
  const [costs, setCosts] = useState<Record<string, Costs>>({});
  const abortRef = useRef<AbortController | null>(null);

  const provider = state.providers.find((p) => p.id === providerId) ?? null;

  /** Which listing is wanted: one that comes back after another provider was chosen is not shown under that one. */
  const listing = useRef(0);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!providerId) return;
    for (const id of new Set([model, ...(provider?.suggested.map((each) => each.id) ?? [])])) {
      const key = `${providerId}/${id}`;
      if (id && !costs[key]) void api.testEstimate(providerId, id).then((found) => setCosts((before) => ({ ...before, [key]: found }))).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId, model]);
  // What to do next is under the list, out of sight in a small window.
  useEffect(() => {
    if (providerId) panelRef.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [providerId]);
  const costOf = (id: string): Costs | undefined => costs[`${providerId}/${id}`];
  const needsKey = provider?.kind === "api-key" && !provider.hasKey;
  /** The models offered by name: those we suggest, but for any the account turns out not to have. */
  const suggested = provider?.suggested.filter((each) => !models || models.some((m) => m.id === each.id)) ?? [];
  const isSuggested = suggested.some((each) => each.id === model);

  useEffect(() => {
    api.detect().then(setDetected).catch(() => setDetected([]));
    return () => abortRef.current?.abort();
  }, []);

  const connection = (): api.Connection => ({
    provider: providerId!,
    ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
    ...(baseUrl.trim() && baseUrl.trim() !== provider?.baseUrl ? { baseUrl: baseUrl.trim() } : {}),
  });
  /** With how long Ollama keeps the model loaded and whether it thinks: kept once its models are listed, used by the test and the save. */
  const withKeepAlive = (): api.Connection => ({
    ...connection(),
    ...(provider?.keepAlive !== undefined ? { keepAlive: keepAlive.trim() } : {}),
    ...(provider?.thinking !== undefined ? { thinking } : {}),
  });

  function choose(p: ProviderSummary, found?: Detection) {
    abortRef.current?.abort();
    listing.current++;
    setBusy(null);
    setProviderId(p.id);
    setApiKey("");
    setBaseUrl(p.baseUrl);
    setKeepAlive(p.keepAlive ?? "");
    setThinking(p.thinking ?? true);
    setError(null);
    setTest({ kind: "idle" });
    setKept(false);
    setModels(found?.models?.length ? found.models : null);
    // One we suggest can be chosen, and its cost seen, before there is a key.
    setModel(found?.models?.[0]?.id ?? p.suggested[0]?.id ?? "");
    // Providers that need nothing more from the person: fetch models straight away.
    if (!found?.models?.length && (p.kind === "local" || p.hasKey)) void findModels({ provider: p.id });
  }

  /** The models a provider offers; by default with what is typed (just chosen: with nothing, as the fields were reset). */
  async function findModels(conn = withKeepAlive()) {
    const mine = ++listing.current;
    setBusy("models");
    setError(null);
    setModels(null);
    setTest({ kind: "idle" });
    setKept(false);
    try {
      const listed = await api.listModels(conn);
      if (mine !== listing.current) return;
      const list = listed.models;
      setModels(list.length ? list : null);
      setModel((before) => (list.some((m) => m.id === before) ? before : (list[0]?.id ?? "")));
      if (list.length === 0) setError(provider?.kind === "local" || conn.provider !== providerId ? "It is running, but has no model yet. Download one in it, then try again." : "It has no model that can teach.");
      if (listed.kept) await showKept();
    } catch (e) {
      if (mine === listing.current) setError((e as Error).message);
    } finally {
      if (mine === listing.current) setBusy(null);
    }
  }

  /** The key and address typed worked and were kept: the key field now shows the saved key. */
  async function showKept() {
    setKept(true);
    setApiKey("");
    onKept(await api.getState());
  }

  /** Whether the model answered. */
  async function runTest(): Promise<boolean> {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let text = "";
    let works = false;
    setTest({ kind: "running", text });
    await api
      .testModel(
        { ...withKeepAlive(), model },
        (e) => {
          if (e.type === "thinking") setTest({ kind: "running", text, thinking: true });
          else if (e.type === "delta") {
            text += e.text;
            setTest({ kind: "running", text });
          } else if (e.type === "done") {
            works = true;
            setTest({ kind: "ok", text, ms: e.ms });
          } else setTest({ kind: "error", text, message: e.message });
        },
        ctrl.signal,
      )
      .catch((e: Error) => {
        if (e.name !== "AbortError") setTest({ kind: "error", text, message: e.message });
      });
    return works;
  }

  /** Tries the model, and keeps it only when it answers: a key without credit is found out here, not in the first lesson. */
  async function testAndSave() {
    setBusy("save");
    setError(null);
    if (test.kind !== "ok" && !(await runTest())) {
      setBusy(null);
      return;
    }
    try {
      onSaved(await api.save({ ...withKeepAlive(), model }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function pick(id: string) {
    untried();
    setModel(id);
  }

  /** Something the model is asked with was changed: what it answered before says nothing of it. */
  function untried() {
    abortRef.current?.abort();
    setTest({ kind: "idle" });
  }

  const canTry = !!provider && !!model && !(needsKey && !apiKey.trim());
  const detectedFor = (id: string) => detected?.find((d) => d.provider === id);
  /** What is here already comes first in its group. */
  const group = (kind: ProviderSummary["kind"]) => state.providers.filter((p) => p.kind === kind).sort((a, b) => Number(!!detectedFor(b.id)) - Number(!!detectedFor(a.id)));

  return (
    <section className="page">
      <div className="page-head">
        <h1>{state.configured ? "Change model" : "Choose your AI"}</h1>
        {state.configured && <InProgressWarning />}
        <p className="lede">
          OpenMente is free. The AI that plans, teaches and grades is one you choose, and you can change it at any time.
          {detected === null && " Looking for what you already have…"}
        </p>
      </div>

      {(["api-key", "local"] as const).map((kind) => (
        <div key={kind} className="provider-group">
          <h2>{kind === "api-key" ? "An online AI" : "One on this computer"}{kind === "api-key" && !state.configured && <span className="badge accent">Suggested</span>}</h2>
          <p className="hint">
            {kind === "api-key"
              ? "Better lessons, and nothing to install. You pay the company for what you use, usually cents at a time, and OpenMente says what a click will cost where it knows the price."
              : "Free, and nothing you write leaves this computer. It needs an app that runs models and a fast computer, and lessons and plans are noticeably weaker."}
          </p>
          <ul className="providers" role="list">
            {group(kind).map((p) => {
              const found = detectedFor(p.id);
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    className={`provider ${p.id === providerId ? "selected" : ""}`}
                    aria-pressed={p.id === providerId}
                    onClick={() => choose(p, found)}
                  >
                    <span className="provider-name">
                      {p.label}
                      {found && <span className="badge accent">Found</span>}
                    </span>
                    <span className="provider-blurb">{found ? found.found : p.blurb}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {provider && (
        <div className="panel" ref={panelRef}>
          <h2>{provider.label}</h2>

          {needsKey && provider.keyUrl && (
            <ol className="key-steps">
              <li>
                <a {...appLink} href={provider.keyUrl} target="_blank" rel="noreferrer">Open the page for keys at {provider.label} ↗</a> and make an account. (A ChatGPT, Claude or Gemini subscription is something else, and doesn't include this.)
              </li>
              <li>Add a few dollars of credit there, if it asks for it. You pay only for what you use.</li>
              <li>Create a key, a long password made for OpenMente, and paste it below. It is kept on this computer.</li>
            </ol>
          )}

          {provider.keyOptional && (
            <label className="field">
              <span>Server address</span>
              <input value={baseUrl} spellCheck={false} onChange={(e) => (untried(), setBaseUrl(e.target.value))} />
              <span className="hint">With the port you set in {provider.label}.</span>
            </label>
          )}

          {(provider.kind === "api-key" || provider.keyOptional) && (
            <label className="field">
              <span>API key {provider.hasKey && <em>— a saved key exists; paste a new one to replace it</em>}</span>
              <div className="path">
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKey}
                  placeholder={provider.hasKey ? "••••••••••••" : provider.keyOptional ? "The key you set, if any" : "Paste your key"}
                  onChange={(e) => (untried(), setApiKey(e.target.value))}
                />
                <button type="button" className="btn secondary" disabled={busy !== null || (needsKey && !apiKey.trim())} onClick={() => void findModels()}>
                  {busy === "models" ? "Checking…" : models ? "Check again" : provider.suggested.length ? "See all its models" : "Connect"}
                </button>
              </div>
              {provider.keyUrl && !needsKey && (
                <span className="hint">
                  <a {...appLink} href={provider.keyUrl} target="_blank" rel="noreferrer">Your keys at {provider.label} ↗</a>
                </span>
              )}
              {provider.keyOptional && <span className="hint">The key you set in {provider.label}. Leave it empty if you turned its key check off.</span>}
            </label>
          )}

          {kept && <p className="hint">✓ Connected and kept: you can give it a job under Models.</p>}
          {provider.kind === "local" && busy === "models" && <p className="muted">Looking for models…</p>}
          {provider.kind === "local" && !provider.keyOptional && !models && busy !== "models" && (
            <div className="actions">
              <button type="button" className="btn secondary" onClick={() => void findModels()}>Try again</button>
              {provider.appUrl && <a {...appLink} href={provider.appUrl} target="_blank" rel="noreferrer">Get {provider.label} ↗</a>}
            </div>
          )}

          {provider.keepAlive !== undefined && (
            <label className="field">
              <span>Keep the model loaded</span>
              <input value={keepAlive} spellCheck={false} placeholder="Ollama's own setting (5m unless you changed it)" onChange={(e) => (untried(), setKeepAlive(e.target.value))} />
              <span className="hint">
                Sent with every request: how long {provider.label} keeps the model in memory afterwards. 10m or 24h, seconds like 3600, -1 to keep it loaded, 0 to unload it right away.
              </span>
            </label>
          )}

          {provider.thinking !== undefined && (
            <label className="check">
              <input
                type="checkbox"
                checked={thinking}
                onChange={(e) => {
                  setThinking(e.target.checked);
                  // The model is asked differently: test it that way before saving.
                  untried();
                }}
              />
              <span>
                Let the model think before it answers
                <span className="hint"> — off: {provider.label} is asked for the answer straight away, which is faster and can be less accurate. Models that don't think are unaffected.</span>
              </span>
            </label>
          )}

          {suggested.length > 0 && (
            <fieldset className="field">
              <legend>Model</legend>
              <div className="options" role="radiogroup">
                {suggested.map((each) => (
                  <label key={each.id} className={`option ${model === each.id ? "selected" : ""}`}>
                    <input type="radio" name="model" checked={model === each.id} onChange={() => pick(each.id)} />
                    <span className="dot" aria-hidden="true" />
                    <span className="option-label">{each.label}</span>
                    <span className="option-hint">{each.note}{sessionCost(costOf(each.id))}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {models && models.some((m) => !suggested.some((each) => each.id === m.id)) && (
            <label className="field">
              <span>{suggested.length ? "Or another of its models" : "Model"}</span>
              <select value={isSuggested ? "" : model} onChange={(e) => pick(e.target.value)}>
                {isSuggested && <option value="" disabled>Choose…</option>}
                {models.filter((m) => !suggested.some((each) => each.id === m.id)).map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </label>
          )}
          {model && <StudyCosts costs={costOf(model)} isElsewhere={provider.id === "ollama" && /[:-]cloud$/.test(model)} hasRoles={state.configured && Object.values(state.roles ?? {}).some(Boolean)} />}

          {test.kind !== "idle" && (
            <div className={`reply ${test.kind}`} aria-live="polite">
              {test.text || (test.kind === "running" ? <span className="muted thinking">{test.thinking ? "Thinking" : "Waiting for the model"}</span> : null)}
              {test.kind === "ok" && <div className="reply-meta ok">Replied in {(test.ms / 1000).toFixed(1)}s. This model works.</div>}
              {test.kind === "error" && <div className="reply-meta error-text">{test.message}</div>}
            </div>
          )}

          {error && <p className="alert error" role="alert">{error}</p>}

          {!provider.keyOptional && (
            <details className="advanced">
              <summary>Advanced</summary>
              <label className="field">
                <span>Server address</span>
                <input value={baseUrl} spellCheck={false} onChange={(e) => (untried(), setBaseUrl(e.target.value))} />
              </label>
            </details>
          )}
        </div>
      )}

      <div className="actions">
        <button type="button" className="btn" disabled={!canTry || busy !== null} onClick={() => void testAndSave()}>
          {busy === "save" ? (test.kind === "ok" ? "Saving…" : "Trying it…") : state.configured ? "Try it and save" : "Try it and continue"}
        </button>
        {test.kind === "running" && <button type="button" className="btn ghost" onClick={untried}>Stop</button>}
        {canTry && test.kind !== "running" && <ActionCost estimate={costOf(model)?.estimate ?? null} />}
        {onCancel && (
          <button type="button" className="btn ghost" onClick={() => (abortRef.current?.abort(), onCancel())}>Cancel</button>
        )}
        {!canTry && <span className="hint">{!provider ? "Choose one above." : needsKey && !apiKey.trim() ? "Paste a key first." : busy === "models" ? "" : provider.kind === "api-key" ? "Press Connect to choose one of its models." : "It needs a model first."}</span>}
      </div>
    </section>
  );
}

/** ": about $0.08–0.47 a lesson", for a model with a price. */
function sessionCost(costs: Costs | undefined): string {
  const session = costs?.session;
  return session?.costUsd?.[1] ? `: about ${costText(session).replace("≈ ", "")} a lesson` : "";
}

/** What a model costs to learn with, as near as is known before anything is studied. */
function StudyCosts({ costs, isElsewhere, hasRoles }: { costs: Costs | undefined; /** One of Ollama's that runs on its servers. */ isElsewhere: boolean; /** Other models were given jobs, and keep them. */ hasRoles: boolean }) {
  const { roadmap, session } = costs ?? {};
  if (isElsewhere) return <p className="hint">This one runs on Ollama's servers, not on this computer: what you write is sent there, and Ollama may charge for it.</p>;
  if (!roadmap || !session) return null;
  const others = hasRoles ? " The jobs you gave other models stay theirs, and are counted here." : "";
  if (noPriceNote(session)) return <p className="hint">Its price isn't known here, so costs will be shown in tokens. Look it up before you start.</p>;
  if (!session.costUsd?.[1]) return <p className="hint">It costs nothing to use.</p>;
  return <p className="hint">About what it costs: {costText(roadmap).replace("≈ ", "")} to plan a course, and {costText(session).replace("≈ ", "")} for a lesson with its practice and tutoring. A rough guess: long lessons and many questions cost more.{others}</p>;
}
