import { useEffect, useRef, useState } from "react";
import { LuBookImage, LuMessageCircleQuestion, LuNotebookPen, LuTarget } from "react-icons/lu";
import * as api from "./api.ts";
import type { GoalSummary, SpaceAsk, SpaceDepth, SpaceView } from "./api.ts";
import { costText, useModelsChanged } from "./CostEstimate.tsx";
import { PanelResizer, panelFitsBesideSidebar, useLessonPanel } from "./LessonPanel.tsx";
import { NotebookPane } from "./Notebooks.tsx";
import { Reader } from "./Reader.tsx";
import { MaterialForm, materialLength } from "./Space.tsx";
import { usePageSaved } from "./SaveFromWindow.tsx";
import { Sketchbook, type DrawnEntry, type SketchLink } from "./Sketchbook.tsx";
import { replyElementId, SpaceTutor, type TutorRequest } from "./SpaceTutor.tsx";
import { SpaceGoals } from "./SpaceGoals.tsx";
import { MaterialSwitch, SpaceMaterials } from "./SpaceMaterials.tsx";

/** What each tool beside the document is called. */
const TOOL_NAMES = { tutor: "Ask the tutor", notebook: "Notes", sketchbook: "Sketchbook", goals: "Goals" } as const;

/**
 * What a question about the document open costs, and how the tutor reads it (RT1): read again when another document
 * is opened, after each answered question (the copy may now be cached), and when the cache would have lapsed.
 */
function useSpaceAsk(slug: string, open: number | null): { ask: SpaceAsk | null; refreshAsk: () => void } {
  const [ask, setAsk] = useState<SpaceAsk | null>(null);
  const [version, setVersion] = useState(0);
  const refreshAsk = () => setVersion((n) => n + 1);
  // The tutor's model changed (MI2): what a question costs follows it.
  const models = useModelsChanged();
  useEffect(() => {
    let live = true;
    api.getSpaceAsk(slug, open).then((a) => live && setAsk(a)).catch(() => live && setAsk(null));
    return () => {
      live = false;
    };
  }, [slug, open, version, models]);
  useEffect(() => {
    if (!ask?.cached) return;
    const t = setTimeout(refreshAsk, Math.max(0, Date.parse(ask.cached.until) - Date.now()) + 1000);
    return () => clearTimeout(t);
  }, [ask?.cached?.until]);
  return { ask, refreshAsk };
}

/** A space is named 'Understand "<title>"' as a goal; on its own page it goes by the title. */
const titleOf = (statement: string) => statement.replace(/^Understand "(.*)"$/, "$1");

/**
 * A research space (D66): the document itself, to read, with its materials above it (when there are
 * several) and the tutor, the notebook and its goals beside it. Laid out as a lesson is (D88): the tools
 * are a strip down the right edge and the open one is a panel docked beside it. Nothing here is
 * generated: a model is called only when you ask the tutor something.
 */
export function SpaceRoom({
  summary,
  onChanged,
  onEdit,
  onNotebooks,
  onGoalStarted,
  onOpenGoal,
}: {
  summary: GoalSummary;
  /** The goal behind the space changed (its level). */
  onChanged: () => void;
  onEdit: () => void;
  onNotebooks: () => void;
  /** A goal the tutor suggested was started. */
  onGoalStarted: () => void;
  onOpenGoal: (slug: string) => void;
}) {
  const { goal } = summary;
  const [view, setView] = useState<SpaceView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sourceId, setSourceId] = useState<number | null>(null);
  /**
   * Where to bring the document to: a section picked in the Goals tab (the block it starts at), or
   * the words a tutor answer rests on. One at a time, and each request counts, so asking for the
   * same place twice goes there twice.
   */
  const [place, setPlace] = useState<{ block: number | null; find: string | null; seq: number }>({ block: null, find: null, seq: 0 });
  const open = (id: number, at: { block?: number; find?: string } = {}) => {
    setSourceId(id);
    setPlace((p) => ({ block: at.block ?? null, find: at.find ?? null, seq: p.seq + 1 }));
  };
  /**
   * The tool that was last open (all three stay mounted), and whether its panel is showing. A space
   * opens with the tutor beside the document where the window has room for it and the sidebar;
   * in a narrower one it opens on the document alone, as a lesson does, and a tool is one click away.
   */
  const [tab, setTab] = useState<keyof typeof TOOL_NAMES>("tutor");
  const [panelOpen, setPanelOpen] = useState(panelFitsBesideSidebar);
  const panel = useLessonPanel(panelOpen);
  /** A tool's button in the strip: opens its panel, or closes it when it is the one showing. */
  const toggle = (t: typeof tab) => {
    if (t === "goals") setGoalsSeen(true);
    setPanelOpen(!(panelOpen && tab === t));
    setTab(t);
  };
  /** Counts goals started on this page, so the Goals tab reads them again. */
  const [goalsVersion, setGoalsVersion] = useState(0);
  /** The Goals tab has been opened: it is read then, not before. */
  const [goalsSeen, setGoalsSeen] = useState(false);
  const [notebookId, setNotebookId] = useState<number | null>(null);
  const [notes, setNotes] = useState<{ refresh: number; noteId: number | null; openSeq: number; marks: number }>({ refresh: 0, noteId: null, openSeq: 0, marks: 0 });
  const [adding, setAdding] = useState(false);
  /** A passage selected in the document and sent to the tutor. */
  const [request, setRequest] = useState<TutorRequest | null>(null);
  /** Counts asks to open the copy's versions from the tutor's conversation (RT6). */
  const [versionsAsked, setVersionsAsked] = useState(0);
  /** Where the learner is in the document open (RT1): the block at the top of the view, read when a question is sent. Not state: scrolling doesn't redraw the page. */
  const reading = useRef<{ sourceId: number; block: number } | null>(null);
  const readingBlock = () => (reading.current && reading.current.sourceId === sourceId ? reading.current.block : null);
  /** The page of its PDF at the top of the view (PD1); null in its text, and for any other document. */
  const readingPage = useRef<{ sourceId: number; page: number } | null>(null);
  const pageOpen = () => (readingPage.current?.sourceId === sourceId ? readingPage.current.page : null);
  /** What a question about the document open costs (RT1), for the tutor and for "Explain simply". */
  const { ask, refreshAsk } = useSpaceAsk(goal.slug, sourceId);
  /** Counts changes made to the document open from the conversation (RT3): the reader reads it again. */
  const [copyChanged, setCopyChanged] = useState(0);
  /** Counts changes made or undone anywhere: what a change asked for costs is read again. */
  const [copyEdits, setCopyEdits] = useState(0);
  const askEstimate = ask?.estimate ?? view?.ask?.estimate ?? null;
  /** Where a sketch in the Sketchbook was drawn (SK8, SK10): its reply in this space's conversation, while it is still there. */
  const sketchLink = ({ from }: DrawnEntry): SketchLink | null => {
    if (from.kind !== "space") return null;
    const goToReply = () => {
      setTab("tutor");
      // Once the tutor's tab is showing.
      requestAnimationFrame(() => document.getElementById(replyElementId(from.messageId))?.scrollIntoView({ block: "start" }));
    };
    return { label: "Go to the conversation", go: goToReply };
  };

  const load = () =>
    api
      .getSpace(goal.slug)
      .then((v) => {
        setView(v);
        setSourceId((id) => (id !== null && v.material.some((m) => m.sourceId === id) ? id : (v.material[0]?.sourceId ?? null)));
      })
      .catch((e: Error) => setError(e.message));
  useEffect(() => {
    void load();
    api.getGoalNotebook(goal.slug).then((b) => setNotebookId(b.notebook.id)).catch(() => {});
  }, [goal.slug]);
  usePageSaved((saved) => {
    if (saved.slug !== goal.slug) return;
    setAdding(false);
    void load();
  });

  async function setLevel(depth: SpaceDepth["id"]) {
    setError(null);
    try {
      await api.chooseSpaceDepth(goal.slug, depth);
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  /** The materials listed to switch between (or remove one, or reorder them); otherwise only the one open shows. */
  const [switching, setSwitching] = useState(false);
  const several = (view?.material.length ?? 0) > 1;
  const current = view?.material.find((m) => m.sourceId === sourceId) ?? null;
  /** The materials in another order: shown at once, and as they are saved again if it couldn't be. */
  const reorder = (material: SpaceView["material"]) => {
    setError(null);
    setView((v) => v && { ...v, material });
    api.orderSpaceMaterial(goal.slug, material.map((m) => m.sourceId)).then(({ material: saved }) => {
      setView((v) => v && { ...v, material: saved });
      refreshAsk();
    }).catch((e: Error) => {
      setError(e.message);
      void load();
    });
  };
  const changeParent = (sourceId: number, parentId: number | null) => {
    setError(null);
    api.setSpaceMaterialParent(goal.slug, sourceId, parentId).then(({ material }) => {
      setView((v) => v && { ...v, material });
      refreshAsk();
    }).catch((e: Error) => {
      setError(e.message);
      void load();
    });
  };

  return (
    <section className={`space-room workspace ${panelOpen ? "with-tutor" : ""}`}>
      <nav className="lesson-rail" aria-label="Tools for this document">
        <button type="button" className={panelOpen && tab === "tutor" ? "active" : ""} aria-pressed={panelOpen && tab === "tutor"} onClick={() => toggle("tutor")}>
          <LuMessageCircleQuestion aria-hidden="true" />
          <span>Ask the tutor</span>
        </button>
        <button type="button" className={panelOpen && tab === "notebook" ? "active" : ""} aria-pressed={panelOpen && tab === "notebook"} onClick={() => toggle("notebook")}>
          <LuNotebookPen aria-hidden="true" />
          <span>Notes</span>
        </button>
        <button type="button" className={panelOpen && tab === "sketchbook" ? "active" : ""} aria-pressed={panelOpen && tab === "sketchbook"} onClick={() => toggle("sketchbook")}>
          <LuBookImage aria-hidden="true" />
          <span>Sketchbook</span>
        </button>
        <button type="button" className={panelOpen && tab === "goals" ? "active" : ""} aria-pressed={panelOpen && tab === "goals"} onClick={() => toggle("goals")}>
          <LuTarget aria-hidden="true" />
          <span>Goals</span>
        </button>
      </nav>
      <header className="space-head">
        <div>
          <h1>{titleOf(goal.statement)}</h1>
          {current && <p className="muted">{[current.site, materialLength(current), current.sections.length <= 1 ? null : `${current.sections.length} sections`].filter(Boolean).join(" · ")}</p>}
        </div>
        <span className="row-end">
          {view && (
            <label className="space-level">
              <span>Level</span>
              <select value={view.depth ?? ""} onChange={(e) => void setLevel(e.target.value as SpaceDepth["id"])} title={view.depth ? `Able to ${view.depths.find((d) => d.id === view.depth)?.can}` : undefined}>
                {!view.depth && <option value="" disabled>Choose…</option>}
                {view.depths.map((d) => (
                  <option key={d.id} value={d.id}>{d.label}</option>
                ))}
              </select>
            </label>
          )}
          <button type="button" className="btn ghost small" onClick={onEdit}>Edit</button>
        </span>
      </header>
      {error && <p className="error-text" role="alert">{error}</p>}
      {adding && (
        <div className="panel">
          <MaterialForm
            submit="Add to this space"
            saveTo={{ goal: goal.slug }}
            onSubmit={async (input) => {
              await api.addSpaceMaterial(goal.slug, input);
              setAdding(false);
              await load();
            }}
            onCancel={() => setAdding(false)}
          />
        </div>
      )}
      <div className="space-cols">
        {/* Left out when it would be empty, so it adds no gap above the text. */}
        {view && (several || !adding) && (
          <nav className="space-contents" aria-label="Materials">
            {/* Only the material open shows; Switch lists them all, to open another, remove one or reorder them. */}
            {/* Nothing open that is listed (one removed, opened from an old citation): the list shows, to pick another. */}
            {several && !switching && current && (
              <MaterialSwitch title={current.title} count={view.material.length} onExpand={() => setSwitching(true)} />
            )}
            {several && (switching || !current) && (
              <>
                <SpaceMaterials
                  material={view.material}
                  openId={sourceId}
                  onOpen={(id) => (setSwitching(false), open(id))}
                  onRemove={(id) => void api.deleteSource(id).then(() => (setSwitching(false), load())).catch((e: Error) => setError(e.message))}
                  onReorder={reorder}
                  onParent={changeParent}
                />
                {current && <button type="button" className="btn ghost small contents-close" aria-expanded onClick={() => setSwitching(false)}>Done ▴</button>}
              </>
            )}
            {!adding && (!several || switching || !current) && <button type="button" className="btn ghost small" onClick={() => setAdding(true)}>+ Add material</button>}
          </nav>
        )}

        <div className="space-doc">
          {sourceId !== null ? (
            <Reader
              key={sourceId}
              sourceId={sourceId}
              find={place.find}
              goto={place.seq ? { block: place.block, seq: place.seq } : null}
              marksVersion={notes.marks}
              copyChanged={copyChanged}
              // A changed copy starts the tutor's prompt afresh: what a question, and a change, cost is read again.
              onCopyChanged={() => {
                setCopyEdits((n) => n + 1);
                refreshAsk();
              }}
              embedded
              editable
              onNoted={() => setNotes((n) => ({ ...n, refresh: n.refresh + 1 }))}
              askCost={askEstimate ? costText(askEstimate) : null}
              onPlace={(block) => {
                reading.current = block === null ? null : { sourceId, block };
              }}
              onPage={(page) => {
                readingPage.current = page === null ? null : { sourceId, page };
              }}
              onAsk={(text, explain) => {
                setTab("tutor");
                setPanelOpen(true);
                setRequest((r) => ({ sourceId, text, explain, seq: (r?.seq ?? 0) + 1 }));
              }}
              versionsAsked={versionsAsked}
              onOpenNote={(id) => {
                setTab("notebook");
                setPanelOpen(true);
                setNotes((n) => ({ ...n, refresh: n.refresh + 1, noteId: id, openSeq: n.openSeq + 1 }));
              }}
              onBack={() => {}}
              onNotebooks={onNotebooks}
            />
          ) : (
            view && <p className="muted">This space has nothing to read yet. Add something above.</p>
          )}
        </div>

        {panelOpen && <PanelResizer {...panel} />}
        {/* Hidden, not removed, when closed: what is in it stays as it was. */}
        <aside className="tutor space-side" hidden={!panelOpen} aria-label={TOOL_NAMES[tab]}>
          <div className="head-row">
            <h2>{TOOL_NAMES[tab]}</h2>
            <button type="button" className="icon-btn" aria-label="Close" onClick={() => setPanelOpen(false)}>×</button>
          </div>
          <div className="space-side-body">
          {/* These two stay mounted from the start: a question half typed, or a note half written, survives a look at the other tab. */}
          <div hidden={tab !== "tutor"}>
            <SpaceTutor
              shown={panelOpen && tab === "tutor"}
              slug={goal.slug}
              request={request}
              current={current ? { sourceId: current.sourceId, title: current.title, scanPages: current.scanPages } : null}
              readingBlock={readingBlock}
              readingPage={pageOpen}
              ask={ask}
              onAnswered={refreshAsk}
              onRead={(id, passage) => open(id, passage ? { find: passage } : {})}
              onKept={() => setNotes((n) => ({ ...n, refresh: n.refresh + 1 }))}
              onGoalStarted={() => {
                setGoalsVersion((n) => n + 1);
                onGoalStarted();
              }}
              onOpenGoal={onOpenGoal}
              onCopyChanged={() => {
                setCopyChanged((n) => n + 1);
                setCopyEdits((n) => n + 1);
                refreshAsk();
              }}
              onDocumentCreated={() => {
                void load();
                refreshAsk();
              }}
              copyEdits={copyEdits}
              onVersions={() => setVersionsAsked((n) => n + 1)}
            />
          </div>
          {/* Read when it is first looked at (and again when a goal was started in the conversation), then kept: a recommendation being made isn't lost by looking at another tab. */}
          {goalsSeen && (
            <div hidden={tab !== "goals"}>
              <SpaceGoals slug={goal.slug} version={goalsVersion} onGoalStarted={onGoalStarted} onOpenGoal={onOpenGoal} onSection={(id, block) => open(id, { block })} />
            </div>
          )}
          {/* Read each time it is opened, so a sketch just drawn is in it. */}
          {panelOpen && tab === "sketchbook" && <Sketchbook slug={goal.slug} linkTo={sketchLink} />}
          <div hidden={tab !== "notebook"} className="space-notes">
            {notebookId !== null && <NotebookPane notebookId={notebookId} refresh={notes.refresh} openNoteId={notes.noteId} openSeq={notes.openSeq} compact footer onShow={(note) => {
              // A passage of one of this space's documents: that document, at the passage.
              const id = note.origin?.kind === "resource" ? note.origin.resourceId : undefined;
              if (id !== undefined && view?.material.some((m) => m.sourceId === id) && note.quote) return void open(id, { find: note.quote });
              return "That passage isn't in this space's documents: open it from the Notebooks page.";
            }} onChanged={() => setNotes((n) => ({ ...n, marks: n.marks + 1 }))} />}
            <button type="button" className="btn ghost small" onClick={onNotebooks}>Open the full notebook</button>
          </div>
          </div>
        </aside>
      </div>
    </section>
  );
}
