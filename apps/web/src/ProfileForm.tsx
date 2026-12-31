import { useEffect, useState } from "react";
import * as api from "./api.ts";
import { type Grade, type Profile, type Slot } from "./api.ts";
import { inDesktopApp } from "./FindBar.tsx";
import { GradeOptions } from "./GradeOptions.tsx";
import { StudyTimes } from "./StudyTimes.tsx";
import { hoursLabel, slotHours } from "./studyPlan.ts";

const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zones: string[] = (() => {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [browserZone];
  }
})();

const LANGUAGES = [["en-US", "English (United States)"]] as const;

/** The longest note about a learner (as the gateway takes it). */
const ABOUT_MAX = 1000;

/** What the form says: setting yourself up, adding someone you teach, or editing the learner shown (who may be you or a student). */
function wordsFor(initial: Profile | null, adding: boolean) {
  if (adding) {
    return {
      title: "Add a learner",
      lede: "Someone you teach: a child, a student. They get their own goals, progress, notebooks and study times; you switch between learners at the top of the sidebar.",
      who: "The learner",
      name: "Their name",
      times: "When they can study",
    };
  }
  if (!initial) return { title: "Tell us about you", lede: "Your tutor plans lessons around the times you can actually study.", who: "You", name: "What should we call you?", times: "When you can study" };
  return {
    title: initial.name?.trim() ? `${initial.name.trim()}'s profile` : "Your profile",
    lede: "Lessons are planned around these study times.",
    who: "Learner",
    name: "Name",
    times: "Study times",
  };
}

interface Props {
  initial: Profile | null;
  onSaved: (p: Profile) => void;
  onCancel?: () => void;
  /** Adding another learner (D99): a student of yours, with their own goals, progress and study times. */
  adding?: boolean;
  /** Open study times and the courses that share them (CAL14); without it, study times are typed here (setting up). */
  onEditStudyTimes?: () => void;
}

/** Onboarding step 2 (and later, settings): language, time zone, and when you can study. */
export function ProfileForm({ initial, onSaved, onCancel, adding = false, onEditStudyTimes }: Props) {
  const [name, setName] = useState(initial?.name ?? "");
  const [language, setLanguage] = useState<string>(initial?.language ?? LANGUAGES[0][0]);
  const [timezone, setTimezone] = useState(initial?.timezone ?? browserZone);
  const [grade, setGrade] = useState<Grade | "">(initial?.grade ?? "");
  const [about, setAbout] = useState(initial?.about ?? "");
  const [typed, setSlots] = useState<Slot[]>(
    initial?.slots.length ? initial.slots : [{ weekday: 2, start: "19:00", minutes: 60 }, { weekday: 4, start: "19:00", minutes: 60 }],
  );
  const words = wordsFor(initial, adding);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Kept by their own dialog when there is one: this form then saves them as they are.
  const slots = onEditStudyTimes && initial ? initial.slots : typed;
  const weeklyHours = slotHours(slots);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const profile: Profile = { name: name.trim() || null, language, timezone, slots, grade: grade || null, about: about.trim() || null };
      if (adding) {
        await api.addLearner(profile);
        onSaved(profile);
      } else onSaved(await api.saveProfile(profile));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="page" onSubmit={(e) => void submit(e)}>
      <div className="page-head">
        <h1>{words.title}</h1>
        <p className="lede">{words.lede}</p>
      </div>

      <div className="section">
        <h2>{words.who}</h2>
        <div className="grid-2">
          <label className="field">
            <span>{words.name} {!adding && <em>optional</em>}</span>
            <input value={name} maxLength={80} required={adding} onChange={(e) => setName(e.target.value)} autoComplete={adding ? "off" : "given-name"} />
          </label>
          <label className="field">
            <span>Language for teaching</span>
            <select value={language} onChange={(e) => setLanguage(e.target.value)}>
              {LANGUAGES.map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="field">
          <span>Grade <em>optional</em></span>
          <select value={grade} onChange={(e) => setGrade(e.target.value as Grade | "")}>
            <option value="">No grade</option>
            <GradeOptions />
          </select>
        </label>
        <label className="field">
          <span>About <em>optional</em></span>
          <textarea
            value={about}
            maxLength={ABOUT_MAX}
            rows={3}
            placeholder="What they enjoy, what helps them learn, what to avoid. For example: loves football and drawing; reads above grade level; gets anxious with timed work."
            onChange={(e) => setAbout(e.target.value)}
          />
          <span className="hint">Your model reads this when it plans a roadmap and writes lessons and practice problems.</span>
        </label>
        <label className="field">
          <span>Time zone</span>
          <select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
            {zones.map((z) => (
              <option key={z} value={z}>{z.replace(/_/g, " ")}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="section">
        <h2>{words.times}</h2>
        {onEditStudyTimes ? (
          <div className="actions">
            <button type="button" className="btn secondary small" onClick={onEditStudyTimes}>Study times and courses…</button>
            <span className="hint">{hoursLabel(weeklyHours)} a week</span>
          </div>
        ) : (
          <>
            <StudyTimes slots={slots} onChange={setSlots} />
            <p className="hint">{slots.length ? `${hoursLabel(weeklyHours)} a week` : "Add at least one time"}</p>
          </>
        )}
      </div>

      {initial && inDesktopApp() && <ThemeChoice />}
      {initial && <ReminderSwitches />}
      {initial && <UpdateSwitch />}

      {error && <p className="alert error" role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" className="btn" disabled={busy || slots.length === 0}>
          {busy ? "Saving…" : adding ? "Add learner" : initial ? "Save" : "Save and continue"}
        </button>
        {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

/** The theme choices, in the order shown. */
export const THEMES: readonly { value: api.Theme; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/**
 * Light, dark or auto (the system's), for the whole app on this computer: saved at once, and the app's window set to it
 * by the desktop app. Shown only there: a browser follows its own setting.
 */
export function ThemeChoice({ initial = null }: { initial?: api.Theme | null }) {
  const [theme, setTheme] = useState<api.Theme | null>(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (initial) return;
    api.getTheme().then(setTheme).catch(() => setTheme(null));
  }, [initial]);
  if (!theme) return null;
  // On failure the choice goes back to what's actually saved.
  const choose = (next: api.Theme) => {
    const before = theme;
    setTheme(next);
    setError(null);
    api.saveTheme(next).then(setTheme).catch((e: Error) => {
      setTheme(before);
      setError(e.message);
    });
  };
  return (
    <div className="section">
      <h2>Appearance</h2>
      <div className="segmented" role="radiogroup" aria-label="Theme">
        {THEMES.map((t) => (
          <button key={t.value} type="button" role="radio" aria-checked={theme === t.value} className={theme === t.value ? "active" : ""} onClick={() => choose(t.value)}>
            {t.label}
          </button>
        ))}
      </div>
      <p className="hint">Auto follows your computer's light or dark setting.</p>
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}

/** Desktop reminders (P3): saved as soon as they're switched. */
function ReminderSwitches() {
  const [r, setR] = useState<api.ReminderSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.getReminders().then(setR).catch(() => setR(null));
  }, []);
  if (!r) return null;
  // One save at a time; on failure the switch goes back to what's actually saved.
  const toggle = (patch: Partial<api.ReminderSettings>) => {
    const before = r;
    setR({ ...r, ...patch });
    setSaving(true);
    setError(null);
    api
      .saveReminders(patch)
      .then(setR)
      .catch((e: Error) => {
        setR(before);
        setError(e.message);
      })
      .finally(() => setSaving(false));
  };
  return (
    <div className="section">
      <h2>Reminders</h2>
      <label className="check">
        <input type="checkbox" checked={r.sessions} disabled={saving} onChange={(e) => toggle({ sessions: e.target.checked })} />
        <span>15 minutes before each study time <em>— a desktop notification saying what's up next</em></span>
      </label>
      <label className="check">
        <input type="checkbox" checked={r.reviews} disabled={saving} onChange={(e) => toggle({ reviews: e.target.checked })} />
        <span>When 5 or more flashcards are due <em>— at most once a day, between 9:00 and 21:00</em></span>
      </label>
      <p className="hint">Shown by the OpenMente app while it's running (it starts at login).</p>
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}

/** Whether the app looks for new versions of itself and its plugins (D178): saved as soon as it's switched. */
function UpdateSwitch() {
  const [updates, setUpdates] = useState<api.Updates | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.getUpdates().then(setUpdates).catch(() => setUpdates(null));
  }, []);
  if (!updates) return null;
  const turn = (check: boolean) => {
    setSaving(true);
    setError(null);
    api.saveUpdates(check).then(setUpdates).catch((e: Error) => setError(e.message)).finally(() => setSaving(false));
  };
  return (
    <div className="section">
      <h2>New versions</h2>
      <label className="check">
        <input type="checkbox" checked={updates.check} disabled={saving} onChange={(e) => turn(e.target.checked)} />
        <span>Look once a day for a new version of OpenMente and its plugins <em>— you are told, and nothing is installed by itself</em></span>
      </label>
      <p className="hint">The list is on GitHub, which learns that this computer asked, and nothing about you or your learning.</p>
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}
