import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isNotNow, sayNotNow } from "../app/dismissals.ts";
import { NewVersionNote } from "../app/NewVersion.tsx";
import { SuggestionPanel } from "./PluginSuggestion.tsx";

const offer = { id: "chess", title: "Chess", about: "Boards to play on.", subjects: ["chess"], version: "0.1.0", size: 35_679_114, update: false };

describe("what the learner is told of", () => {
  it("a plugin that fits a goal: what it does, its size, and a way to say no", () => {
    const html = renderToStaticMarkup(<SuggestionPanel offer={offer} onAdd={async () => {}} onClose={() => {}} />);
    for (const said of ["The Chess plugin fits this goal", "Boards to play on. It is 36 MB to download", "Not now", "Add Chess"]) expect(html).toContain(said);
  });

  it("a new version of the app, with where to get it", () => {
    const html = renderToStaticMarkup(<NewVersionNote newer={{ version: "0.2.0", about: "Plugins that fit <b>your</b> goals.", page: "https://github.com/mixedbits/open-mente/releases/tag/v0.2.0" }} onDismiss={() => {}} />);
    expect(html).toContain("OpenMente 0.2.0 is out. Plugins that fit &lt;b&gt;your&lt;/b&gt; goals.");
    expect(html).toContain('href="https://github.com/mixedbits/open-mente/releases/tag/v0.2.0"');
  });

  it("once: Not now is kept, and anything odd that was kept is as nothing", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    expect(isNotNow("plugin chess g1", storage)).toBe(false);
    sayNotNow("plugin chess g1", storage);
    sayNotNow("version 0.2.0", storage);
    expect([isNotNow("plugin chess g1", storage), isNotNow("plugin chess g2", storage), isNotNow("version 0.2.0", storage), isNotNow("version 0.2.1", storage)]).toEqual([true, false, true, false]);
    for (const odd of ["{", "{}", "[1, null]"]) {
      kept.set("openmente.notNow", odd);
      expect(isNotNow("version 0.2.0", storage)).toBe(false);
    }
    expect(isNotNow("x", null)).toBe(false);
  });
});
