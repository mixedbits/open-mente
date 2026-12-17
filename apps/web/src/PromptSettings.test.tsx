import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, putBackPromptTemplate, savePromptTemplate, type PromptKindView, type PromptSettings as Settings } from "./api.ts";
import { SettingsTabs } from "./app/SettingsTabs.tsx";
import { CompareView, EditableKind, KindRow, PromptKindList, SaveError } from "./PromptSettings.tsx";
import { byGroup, comparison, formChanged, kindTag, sentTemplate, slotsLeftOut, templateChanged, templateEditor, templateText, updatedNotice, withSlotAdded, withSlotToggled, withTemplateText } from "./promptSettings.ts";

// Settings → Prompts (PX5).

afterEach(() => vi.unstubAllGlobals());

const LESSON: PromptKindView = {
  id: "lesson",
  group: "Lessons",
  name: "Lessons",
  noun: "lesson",
  description: "What the lesson writer is told.",
  readOnly: false,
  slots: [{ name: "math rules", description: "How mathematics is written in the lesson." }],
  app: [{ text: "You write lessons.\n\n" }, { text: "Return ONLY a JSON object.", form: true }, { text: "\n\nRules:\n- Be clear." }, { slot: "math rules" }],
  yours: null,
};
const CHECKS: PromptKindView = {
  id: "checks",
  group: "Checks and exams",
  name: "Checkpoints, starting checks and Standing exams",
  noun: "check",
  description: "Written with each subject's practice prompt: always the app's.",
  readOnly: true,
  slots: [],
  app: [{ text: "You write math problems.\n\n" }, { text: "Return ONLY a JSON object.", form: true }],
  variants: [
    { label: "Math", app: [{ text: "You write math problems.\n\n" }, { text: "Return ONLY a JSON object.", form: true }] },
    { label: "History", app: [{ text: "You write history questions." }] },
  ],
  yours: null,
};
const YOURS: PromptKindView = {
  ...LESSON,
  yours: { pieces: [{ text: "You write short lessons.\n\n" }, { text: "Return ONLY a JSON object.", form: true }], changedAt: "2026-12-17T12:00:00.000Z", updated: false, base: LESSON.app },
};
const SETTINGS: Settings = { kinds: [LESSON, CHECKS], worksheets: "Worksheets are written with the practice prompts above.", checks: "Checks are always made from the app's prompt." };
const noActions = { save: async () => {}, putBack: async () => {}, reload: () => {} };

describe("the Prompts tab (PX5)", () => {
  it("is a settings tab beside the others", () => {
    const html = renderToStaticMarkup(<SettingsTabs view="prompts" learner="Ada" onView={() => {}} />);
    expect(html).toMatch(/aria-current="page"[^>]*>Prompts<\/button>/);
    for (const label of ["Ada", "Usage &amp; cost", "Model"]) expect(html).toContain(label);
  });

  it("lists each kind by group with its tag: the app's, yours, or the app's always for checks", () => {
    expect(kindTag(LESSON)).toBe("The app's");
    expect(kindTag(YOURS)).toBe("Yours");
    expect(byGroup(SETTINGS.kinds).map((g) => g.group)).toEqual(["Lessons", "Checks and exams"]);
    const html = renderToStaticMarkup(<PromptKindList settings={SETTINGS} opened={null} onOpen={() => {}} onChanged={() => {}} onReload={() => {}} />);
    expect(html).toContain("<h2>Lessons</h2>");
    expect(html).toContain("What the lesson writer is told.");
    expect(html).toMatch(/badge muted">The app&#x27;s</);
    expect(html).toContain("The app&#x27;s, always");
    expect(renderToStaticMarkup(<KindRow kind={YOURS} open={false} onOpen={() => {}} />)).toMatch(/badge soft">Yours</);
  });

  it("shows a check's prompt read only, by subject, saying checks are always made from it", () => {
    const html = renderToStaticMarkup(<PromptKindList settings={SETTINGS} opened="checks" onOpen={() => {}} onChanged={() => {}} onReload={() => {}} />);
    expect(html).toContain("Checks are always made from the app&#x27;s prompt.");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("Save as yours");
    expect(html).toContain("<option value=\"1\">History</option>");
    expect(html).toContain("You write math problems.");
  });

  it("opens a kind that can be changed as text to change, its slots as chips, the form marked", () => {
    const html = renderToStaticMarkup(<PromptKindList settings={SETTINGS} opened="lesson" onOpen={() => {}} onChanged={() => {}} onReload={() => {}} />);
    expect(html.match(/<textarea/g)).toHaveLength(3);
    expect(html).toContain("The form the app reads its answer in");
    expect(html).toMatch(/class="prompt-text prompt-form"/);
    expect(html).toContain('aria-label="Leave out math rules"');
    expect(html).toContain(">How mathematics is written in the lesson.</span>");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save as yours<\/button>/);
    expect(html).not.toContain("Put the app&#x27;s back");
  });
});

describe("changing a kind's instructions (PX5)", () => {
  it("keeps or leaves out slots, puts one left out back, and saves the text as typed with the form still marked", () => {
    const start = templateEditor(LESSON.app);
    const changed = withSlotToggled(withTemplateText(start, 2, "\n\nRules:\n- Be brief."), 3);
    expect(templateChanged(changed, LESSON.app)).toBe(true);
    expect(sentTemplate(changed)).toEqual([{ text: "You write lessons.\n\n" }, { text: "Return ONLY a JSON object.", form: true }, { text: "\n\nRules:\n- Be brief." }]);
    expect(sentTemplate(withSlotToggled(changed, 3))).toContainEqual({ slot: "math rules" });
    const saved = templateEditor(sentTemplate(changed));
    expect(slotsLeftOut(LESSON, saved)).toEqual(["math rules"]);
    expect(sentTemplate(withSlotAdded(saved, "math rules")).at(-1)).toEqual({ slot: "math rules" });
  });

  it("warns when the part asking for the form is changed or taken away", () => {
    const start = templateEditor(LESSON.app);
    expect(formChanged(LESSON.app, sentTemplate(withTemplateText(start, 0, "You write lessons for adults.\n\n")))).toBe(false);
    const broken = withTemplateText(start, 1, "Answer in prose.");
    expect(formChanged(LESSON.app, sentTemplate(broken))).toBe(true);
    const warned = renderToStaticMarkup(<EditableKind kind={LESSON} actions={noActions} initial={broken} />);
    expect(warned).toContain("the app may not be able to read what comes back");
    expect(warned).toMatch(/<button type="button" class="btn">Save as yours<\/button>/);
    expect(renderToStaticMarkup(<EditableKind kind={LESSON} actions={noActions} />)).not.toContain("the app may not be able to read");
  });

  it("offers Put the app's back and Compare once changed, and putting back asks the gateway to", async () => {
    const html = renderToStaticMarkup(<EditableKind kind={YOURS} actions={noActions} />);
    expect(html).toContain("Put the app&#x27;s back");
    expect(html).toContain("Compare with the app&#x27;s");
    expect(html).toContain("Yours, changed Dec 17");
    const fetchMock = vi.fn(async () => Response.json(LESSON));
    vi.stubGlobal("fetch", fetchMock);
    expect(await putBackPromptTemplate("lesson", YOURS.yours!.changedAt)).toEqual(LESSON);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/prompt-settings/lesson");
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(String(init.body))).toEqual({ changedAt: "2026-12-17T12:00:00.000Z" });
  });
});

describe("Compare (PX5)", () => {
  it("shows yours against the app's now", () => {
    expect(comparison(LESSON)).toEqual({ update: null, yours: null });
    expect(comparison(YOURS)).toEqual({ update: null, yours: { app: templateText(LESSON.app), yours: templateText(YOURS.yours!.pieces) } });
    expect(templateText(LESSON.app)).toContain("{math rules}");
    const html = renderToStaticMarkup(<CompareView kind={YOURS} />);
    expect(html).toContain("The app&#x27;s now, and yours");
    expect(html).toContain("<ins>short </ins>");
    expect(html).not.toContain("when you changed it");
  });

  it("after an update, says so, and shows the app's before and now as well", () => {
    const old = [{ text: "You write lessons, slowly.\n\n" }, { text: "Return ONLY a JSON object.", form: true as const }];
    const updated: PromptKindView = { ...YOURS, yours: { ...YOURS.yours!, updated: true, base: old } };
    expect(updatedNotice(YOURS)).toBeNull();
    expect(updatedNotice(updated)).toBe("The app's lesson prompt was updated since you changed it.");
    expect(comparison(updated).update).toEqual({ before: templateText(old), now: templateText(LESSON.app) });
    const html = renderToStaticMarkup(<EditableKind kind={updated} actions={noActions} />);
    expect(html).toContain("The app&#x27;s lesson prompt was updated since you changed it.");
    expect(html).toContain(">Compare</button>");
    expect(renderToStaticMarkup(<CompareView kind={updated} />)).toContain("The app&#x27;s, when you changed it, and now");
  });
});

const LOCKED_LESSON: PromptKindView = {
  ...LESSON,
  slots: [...LESSON.slots, { name: "check rules", description: "The rules on check questions for the concept's subject." }],
  app: [...LESSON.app, { text: "\n- 1–3 check questions with a short rubric each.", locked: true }, { slot: "check rules", locked: true }],
};

describe("a lesson's parts for check questions (PX5)", () => {
  it("are shown, marked as the app's for check questions, and can't be changed or left out", () => {
    const html = renderToStaticMarkup(<EditableKind kind={LOCKED_LESSON} actions={noActions} />);
    expect(html).toContain("The app&#x27;s, for check questions: always as the app asks");
    expect(html).toContain("1–3 check questions with a short rubric each.");
    expect(html).not.toContain('aria-label="Leave out check rules"');
    expect(html.match(/<textarea/g)).toHaveLength(3);
    const start = templateEditor(LOCKED_LESSON.app);
    expect(withTemplateText(start, 4, "none")).toEqual(start);
    expect(withSlotToggled(start, 5)).toEqual(start);
    expect(sentTemplate(start).slice(-2)).toEqual([{ text: "\n- 1–3 check questions with a short rubric each.", locked: true }, { slot: "check rules", locked: true }]);
  });
});

describe("the editor's names for a screen reader (PX5)", () => {
  it("names each text box apart, puts the slot's name in Put back, and shows what a slot is", () => {
    const html = renderToStaticMarkup(<EditableKind kind={LESSON} actions={noActions} initial={withSlotToggled(templateEditor(LESSON.app), 3)} />);
    expect(html).toContain('aria-label="Instructions, part 1"');
    expect(html).toContain('aria-label="The part asking for the form, part 2"');
    expect(html).toContain('aria-label="Instructions, part 3"');
    expect(html).toContain('aria-label="Put back math rules"');
    const shown = renderToStaticMarkup(<EditableKind kind={LESSON} actions={noActions} />);
    const described = /aria-describedby="([^"]+)"/.exec(shown)![1]!;
    expect(shown).toContain(`<span class="hint" id="${described}">How mathematics is written in the lesson.</span>`);
  });
});

describe("a change made elsewhere (PX5)", () => {
  it("sends when the editor opened it, and a refusal says to reload, with Reload", async () => {
    const fetchMock = vi.fn(async () => Response.json({ error: "changed_elsewhere", message: "Changed elsewhere; reload to see it." }, { status: 409 }));
    vi.stubGlobal("fetch", fetchMock);
    const refused = await savePromptTemplate("lesson", LESSON.app, null).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(409);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ pieces: LESSON.app, changedAt: null });
    const html = renderToStaticMarkup(<SaveError error="Changed elsewhere; reload to see it." stale onReload={() => {}} />);
    expect(html).toContain("Changed elsewhere; reload to see it.");
    expect(html).toContain(">Reload</button>");
    expect(renderToStaticMarkup(<SaveError error="Something else." stale={false} onReload={() => {}} />)).not.toContain("Reload");
  });
});
