import { useEffect, useRef, useState, type ReactNode } from "react";
import { LuCompass } from "react-icons/lu";
import * as api from "./api.ts";
import { useActionEstimates, useModelsChanged } from "./CostEstimate.tsx";
import { EarlierConversations } from "./EarlierConversations.tsx";
import { InlineText, MathText } from "./MathText.tsx";
import { replyParts } from "./suggested.ts";
import { PanelResizer, panelFitsBesideSidebar, useLessonPanel } from "./LessonPanel.tsx";
import { stopsWithEither } from "./StopReply.tsx";
import { TutorDrawer, type TutorSend } from "./TutorDrawer.tsx";

/** A goal's name as a GOAL line's title is read. */
const goalName = (s: string) => s.replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim();

/** A message of an archived conversation: what it says, and the courses it proposed. */
function ArchivedMessage({ message }: { message: api.AdvisorView["messages"][number] }) {
  if (message.role === "user") return <MathText text={message.text} />;
  const { rest, goals } = replyParts(message.text);
  return (
    <>
      <MathText text={rest} />
      {goals.length > 0 && <ul>{goals.map((g, i) => <li key={i}><InlineText text={g.why ? `${g.title}: ${g.why}` : g.title} /></li>)}</ul>}
    </>
  );
}

/**
 * The advisor beside Home (AD1, AD2): a tutor for planning what to learn, in the strip and docked panel every tutor
 * has. It replies as a tutor does (streamed, math drawn), tuned to design courses and advise on them; a course it
 * proposes comes with Start goal, which calls no model. Its conversation is kept, per learner. Open when Home opens,
 * where the panel fits beside the sidebar.
 */
export function useAdvisor({ goals, onOpenGoal, onGoalStarted }: { goals: { statement: string; slug: string; status: string; space?: unknown }[]; onOpenGoal: (slug: string) => void; onGoalStarted: () => void }): { open: boolean; node: ReactNode; /** Open the panel. */ show: () => void } {
  const [open, setOpen] = useState(panelFitsBesideSidebar);
  const [view, setView] = useState<api.AdvisorView | null>(null);
  // A reply's cost: the page's own estimate, else the advisor's usual one, not a lesson tutor's, which may draw unasked (SK13).
  const costs = useActionEstimates();
  const [error, setError] = useState<string | null>(null);
  const panel = useLessonPanel(open);
  /** The archived conversations are shown, in the place of the one going on (AR2). */
  const [showsEarlier, setShowsEarlier] = useState(false);
  /** The last message kept of the conversation shown: what Start over deletes is this one. */
  const last = useRef<number | null>(null);
  // A reply still being written when Home is left is stopped: it would be paid for and thrown away.
  const leaving = useRef(new AbortController());
  useEffect(() => {
    const ctrl = new AbortController();
    leaving.current = ctrl;
    let live = true;
    api.advisor().then((v) => {
      if (!live) return;
      last.current = v.last;
      setView(v);
    }, (e: Error) => live && setError(e.message));
    return () => {
      live = false;
      ctrl.abort();
    };
  }, []);
  // The tutor's model changed (MI3; the advisor runs as the tutor): what a question costs read again, the conversation kept.
  const models = useModelsChanged();
  useEffect(() => {
    if (!models) return;
    let live = true;
    api.advisor().then((v) => live && setView((was) => (was ? { ...was, ask: v.ask } : v)), () => {});
    return () => {
      live = false;
    };
  }, [models]);
  const send: TutorSend = async (question, onDelta, o) => {
    const stop = stopsWithEither(leaving.current.signal, o.signal);
    try {
      last.current = await api.askAdvisor(question, onDelta, stop.signal);
    } finally {
      stop.release();
    }
  };
  const keepArchived = (archived: api.ArchivedConversation[]) => setView((v) => (v ? { ...v, archived } : v));
  // What it proposes and the learner already has (a goal still being studied) offers Open goal: names compared as a
  // GOAL line's are read (spaces and a closing full stop aside), as the gateway compares them.
  const started = goals.filter((g) => g.status !== "done" && !g.space).map((g) => ({ title: goalName(g.statement), slug: g.slug }));
  const node = (
    <>
      <nav className="lesson-rail" aria-label="Tools for this page">
        <button type="button" className={open ? "active" : ""} aria-pressed={open} onClick={() => setOpen(!open)}>
          <LuCompass aria-hidden="true" />
          <span>Advisor</span>
        </button>
      </nav>
      {open && <PanelResizer {...panel} />}
      {open && error && !view && (
        <aside className="tutor" aria-label="Your advisor">
          <p className="error-text" role="alert">{error}</p>
        </aside>
      )}
      {view && (
        <TutorDrawer
          showModel
          initial={view.messages}
          send={send}
          gradedOption={false}
          title="Your advisor"
          intro={view.ask ? "Tell your advisor what you're curious about, or what you want to be able to do. It asks a few questions, then designs courses that fit; you choose which to start. Ask it for advice on your goals too." : "Connect a model in Settings to talk with your advisor."}
          canAsk={!!view.ask}
          reread={async () => {
            const now = await api.advisor();
            // A Stop that came just after the turn was kept: the same conversation, a turn longer.
            if (now.messages.length > 0) last.current = now.last;
            return now.messages;
          }}
          estimate={view.ask?.estimate ?? costs?.advisor ?? null}
          most={view.ask?.more ?? null}
          slug=""
          goalsFrom={{ started, start: (g) => api.startAdvisedGoal(g) }}
          onGoalStarted={onGoalStarted}
          onOpenGoal={onOpenGoal}
          onClear={async () => {
            await api.clearAdvisor(last.current);
            last.current = null;
          }}
          onArchive={async () => {
            keepArchived((await api.archiveAdvisor()).archived);
            last.current = null;
          }}
          earlier={{
            count: view.archived.length,
            shown: showsEarlier,
            onShow: () => setShowsEarlier(true),
            list: ({ busy, onContinued }) => (
              <EarlierConversations
                archived={view.archived}
                show={(m) => <ArchivedMessage message={m} />}
                busy={busy}
                onClose={() => setShowsEarlier(false)}
                archive={{
                  read: api.archivedAdvisor,
                  goOn: async (at) => {
                    const now = await api.unarchiveAdvisor(at);
                    keepArchived(now.archived);
                    last.current = now.last;
                    onContinued(now.messages);
                  },
                  remove: async (at) => {
                    const { archived } = await api.deleteArchivedAdvisor(at);
                    keepArchived(archived);
                    return archived;
                  },
                }}
              />
            ),
          }}
          open={open}
          onClose={() => setOpen(false)}
          quote={null}
          onClearQuote={() => {}}
          onRestoreQuote={() => {}}
        />
      )}
    </>
  );
  const show = () => {
    setOpen(true);
    setShowsEarlier(false);
    // Where to type, also when it was already open.
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('aside.tutor[aria-label="Your advisor"] textarea')?.focus());
  };
  return { open, node, show };
}
