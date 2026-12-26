import * as api from "../api.ts";
import type { SessionView } from "../api.ts";
import { Code } from "../Code.tsx";
import { InlineText, MathText } from "../MathText.tsx";
import { ResourceTitle } from "../ResourceTitle.tsx";
import { TutorArtworks } from "../TutorArtworks.tsx";

type Lesson = NonNullable<SessionView["lesson"]>;
type Source = NonNullable<SessionView["sources"]>[number];
type Section = Lesson["sections"][number];
type Example = Lesson["workedExamples"][number];

const SOURCE_KIND: Record<string, string> = { text: "Text", paper: "Paper", video: "Video", site: "Site", person: "Person", tool: "Tool" };

/** Open a resource in the lesson, with the tutor beside it (RL1a). */
type OnRead = (s: Source) => void;

function SourceLine({ s, onRead }: { s: Source; onRead?: OnRead | undefined }) {
  return (
    <>
      <span className="tag">{SOURCE_KIND[s.kind] ?? s.kind}</span>{" "}
      <ResourceTitle title={s.title} url={s.url} />
      {s.locator ? `, ${s.locator}` : ""}
      {/* A saved copy is read here, with the tutor beside it, as in a research space. */}
      {onRead && s.copy && (
        <>
          {" "}
          <button type="button" className="btn ghost small" onClick={() => onRead(s)}>Read</button>
        </>
      )}
    </>
  );
}

/** What a lesson's fixed parts are called (D101): by age band, and as they always were where there is none. */
const BLOCK_NAMES: Record<api.Band | "none", { objectives: string; explore: string; examples: string; roundup: string; mistakes: string }> = {
  k2: { objectives: "Your goals", explore: "Try it", examples: "Look", roundup: "Remember", mistakes: "Watch out" },
  "35": { objectives: "Your goals", explore: "Explore", examples: "Examples", roundup: "Round up", mistakes: "Watch out" },
  "68": { objectives: "Objectives", explore: "Explore", examples: "Examples", roundup: "Round up", mistakes: "Common mistakes" },
  "912": { objectives: "Objectives", explore: "Explore", examples: "Worked examples", roundup: "Key ideas", mistakes: "Common mistakes" },
  none: { objectives: "Objectives", explore: "Try it first", examples: "Worked examples", roundup: "Key ideas", mistakes: "Common mistakes" },
};

/** The reading the session assigned: read before the explanation, which is a guide to it. */
function ReadFirst({ reading, onRead }: { reading: Source; onRead?: OnRead | undefined }) {
  return (
    <div className="panel reading">
      <h3>Read first</h3>
      <p><SourceLine s={reading} onRead={onRead} /></p>
      <p className="muted">This explanation is a guide to that reading, from your resources. Read it, then come back for the questions.</p>
    </div>
  );
}

/** The learner's other sources for the concept, in one line. */
function OtherSources({ sources, onRead }: { sources: Source[]; onRead?: OnRead | undefined }) {
  return (
    <p className="muted lesson-sources">
      From your resources:{" "}
      {sources.map((s, i) => (
        <span key={s.id}>{i > 0 ? " · " : ""}<SourceLine s={s} onRead={onRead} /></span>
      ))}
    </p>
  );
}

function TooBig({ left }: { left: string }) {
  return (
    <p className="alert muted-alert" role="note">
      <strong>This concept is too big for one lesson.</strong> {left} You can give it its own roadmap with <strong>Break down</strong>, in the
      menu (⋮) at the end of its row on the goal page.
    </p>
  );
}

/** How the lesson reads, as the app measured it: a grade, or the length of its sentences where no grade could be worked out. */
function measuredReading(reading: NonNullable<Lesson["reading"]>): string {
  if (reading.grade === null) return `Its sentences average ${Math.round(reading.sentenceWords)} words`;
  if (Math.round(reading.grade) < 1) return "It reads below grade 1";
  return `It reads at about grade ${Math.round(reading.grade)}`;
}

function ReadingLevel({ reading }: { reading: NonNullable<Lesson["reading"]> }) {
  return (
    <p className="hint reading-level">
      Written for {api.gradeLabel(reading.for)}.{" "}
      {measuredReading(reading)}
      {reading.rewritten ? " (after being asked for again, simpler)" : ""}; the subject's own terms can raise that.
    </p>
  );
}

function Objectives({ lesson, name }: { lesson: Lesson; name: string }) {
  return (
    <section className="lesson-block objectives">
      {(lesson.objectives?.length ?? 0) > 0 && (
        <>
          <h2 className="block-banner">{name}</h2>
          <ul className="rubric">{lesson.objectives!.map((o, i) => <li key={i}><MathText text={o} /></li>)}</ul>
        </>
      )}
      {lesson.standard && <p className="hint">From your syllabus: {lesson.standard}</p>}
    </section>
  );
}

function Explore({ steps, name }: { steps: string[]; name: string }) {
  return (
    <section className="lesson-block explore">
      <h2 className="block-banner">{name}</h2>
      <ul className="explore-steps">{steps.map((x, i) => <li key={i}><MathText text={x} /></li>)}</ul>
    </section>
  );
}

/** The number of a section's first figure: figures are numbered through the lesson. */
function firstFigureNumber(sections: Section[], index: number): number {
  return sections.slice(0, index).reduce((n, x) => n + (x.artworks?.length ?? 0), 1);
}

function DocFigures({ figures }: { figures: NonNullable<Section["figures"]> }) {
  return (
    <div className="tutor-artworks lesson-figures doc-figures">
      {figures.map((f) => (
        <figure key={f.id} className="artwork tutor-artwork">
          <img src={api.figureImage(f.id)} alt={f.caption || `A figure from page ${f.page} of your document`} loading="lazy" />
          <figcaption>
            {f.caption && <span className="figure-text"><InlineText text={f.caption} /></span>}
            <span className="hint figure-source">From {f.from ? `“${f.from}”` : "your course document"}, page {f.page}</span>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

function LessonSection({ section: s, figureFrom }: { section: Section; figureFrom: number }) {
  return (
    <section className="lesson-section">
      {/* A heading may hold a formula ("The Born rule: $|\Psi|^2$ …"): drawn like the text below it. */}
      <h2><InlineText text={s.heading} /></h2>
      {/* As in a textbook: a figure above the text that discusses it, numbered through the lesson, with a caption. */}
      <TutorArtworks works={s.artworks ?? []} figureFrom={figureFrom} />
      {/* Figures from the learner's own course document (D97): above the text written around them, with caption and page. */}
      {(s.figures?.length ?? 0) > 0 && <DocFigures figures={s.figures!} />}
      {/* The text, with its margin note beside it where there is room. */}
      <div className={`section-body${s.note ? " has-note" : ""}`}>
        <MathText text={s.body} movable />
        {s.note && <aside className="margin-note"><MathText text={s.note} movable /></aside>}
      </div>
      {/* The rule the section arrives at, apart from the reasoning that led to it. */}
      {s.rule && <div className="rule-box"><MathText text={s.rule} movable /></div>}
    </section>
  );
}

/** A worked example that was checked says how: its code was run, or its answer was checked. */
function VerifiedBadge({ code }: { code: boolean }) {
  if (code) return <span className="badge ok" title="The example code was run and passed its checks">✓ Code ran</span>;
  return <span className="badge ok" title="The answer was checked with SymPy">✓ Answer checked</span>;
}

function WorkedExampleCard({ example: ex, n }: { example: Example; n: number }) {
  return (
    <div className="panel example">
      <div className="head-row">
        <span className="badge muted">Example {n}</span>
        {ex.verified && <VerifiedBadge code={!!ex.code} />}
      </div>
      <MathText text={ex.problem} movable />
      {ex.code && <pre className="code-example"><Code code={ex.code} lang="python" /></pre>}
      <details>
        <summary>Work through it{ex.answer ? <> · answer <code>{ex.answer}</code></> : null}</summary>
        <MathText text={ex.steps} movable />
      </details>
    </div>
  );
}

function WorkedExamples({ examples, name }: { examples: Example[]; name: string }) {
  return (
    <section className="lesson-section examples">
      <h2 className="block-banner">{name}</h2>
      {examples.map((ex, i) => (
        <WorkedExampleCard key={i} example={ex} n={i + 1} />
      ))}
    </section>
  );
}

/** The worked examples after a guided lesson's reading (GU4), as a written lesson shows them. */
export function ExamplesAfterReading({ examples, band }: { examples: Example[]; band: api.Band | null }) {
  return (
    <div className="page lesson guided-examples" {...(band ? { "data-band": band } : {})}>
      <WorkedExamples examples={examples} name={BLOCK_NAMES[band ?? "none"].examples} />
    </div>
  );
}

/** How the lesson ends: its key ideas, and the mistakes to watch for beside them. */
function RoundUp({ lesson, names }: { lesson: Lesson; names: { roundup: string; mistakes: string } }) {
  return (
    <div className="grid-2">
      <div className="panel roundup">
        <h2 className="block-banner">{names.roundup}</h2>
        <ul className="rubric">{lesson.keyIdeas.map((k) => <li key={k}><MathText text={k} /></li>)}</ul>
      </div>
      {lesson.commonMistakes.length > 0 && (
        <div className="panel mistakes">
          <h2 className="block-banner">{names.mistakes}</h2>
          <ul className="rubric">{lesson.commonMistakes.map((k) => <li key={k}><MathText text={k} /></li>)}</ul>
        </div>
      )}
    </div>
  );
}

export function LessonView({ lesson, sources = [], reading = null, band = null, onRead }: { lesson: Lesson; sources?: NonNullable<SessionView["sources"]>; reading?: SessionView["reading"]; /** The age band the page is laid out for; null: none. */ band?: api.Band | null; /** Read a resource in the lesson (RL1a); absent: they are only named. */ onRead?: OnRead }) {
  const others = sources.filter((s) => s.id !== reading?.id);
  const names = BLOCK_NAMES[band ?? "none"];
  return (
    // The band chooses how the parts look (styles.css); the lesson's words are the same in every band.
    <div className="page lesson" {...(band ? { "data-band": band } : {})}>
      {reading && <ReadFirst reading={reading} onRead={onRead} />}
      {others.length > 0 && <OtherSources sources={others} onRead={onRead} />}
      {lesson.tooBig && <TooBig left={lesson.tooBig} />}
      <MathText text={lesson.intro} className="lede" movable />
      {/* Written for a grade: what the app measured, so whoever is in charge can see it wasn't left to the model's say-so. */}
      {lesson.reading && <ReadingLevel reading={lesson.reading} />}
      {/* What the learner will be able to do by the end (LD1), and the entry of their syllabus it covers. */}
      {((lesson.objectives?.length ?? 0) > 0 || lesson.standard) && <Objectives lesson={lesson} name={names.objectives} />}
      {/* Something to do before reading on: the explanation then answers what was just met. */}
      {(lesson.explore?.length ?? 0) > 0 && <Explore steps={lesson.explore!} name={names.explore} />}
      {lesson.sections.map((s, i) => (
        <LessonSection key={s.heading} section={s} figureFrom={firstFigureNumber(lesson.sections, i)} />
      ))}
      {lesson.workedExamples.length > 0 && <WorkedExamples examples={lesson.workedExamples} name={names.examples} />}
      <RoundUp lesson={lesson} names={names} />
    </div>
  );
}

/** The lesson's stretch task (LD1): one optional, ungraded task a level harder, for a learner who wants more. */
export function StretchTask({ lesson }: { lesson: { stretch?: string | null } }) {
  if (!lesson.stretch) return null;
  return (
    <div className="stretch">
      <h3>Go further <em>optional, not graded</em></h3>
      <MathText text={lesson.stretch} />
    </div>
  );
}
