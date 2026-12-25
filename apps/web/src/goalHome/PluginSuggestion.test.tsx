import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NewVersionNote, PluginUpdateNote } from "../app/NewVersion.tsx";
import { SuggestionPanel } from "./PluginSuggestion.tsx";

const offer = { id: "chess", title: "Chess", about: "Boards to play on.", subjects: ["chess"], version: "0.1.0", size: 35_679_114, update: false };

describe("what the learner is told of", () => {
  it("a plugin that fits a goal: what it does, its size, and a way to say no", () => {
    const html = renderToStaticMarkup(<SuggestionPanel offer={offer} onAdd={async () => {}} onClose={() => {}} />);
    for (const said of ["The Chess plugin fits this goal", "Boards to play on. It is 36 MB to download, and is off until you turn it on in Settings → Plugins.", "Not now", "Add Chess"]) expect(html).toContain(said);
  });

  it("a new version of a plugin, which is put in only when they say so", () => {
    let updated = 0;
    const html = renderToStaticMarkup(<PluginUpdateNote update={{ id: "chess", title: "Chess", version: "0.3.0", size: 35_679_114, has: "0.2.0" }} onUpdate={async () => updated++} onClose={() => {}} />);
    for (const said of ["A new version of the Chess plugin is available: 0.3.0 (you have 0.2.0", "36 MB", ">Update<", "Not now"]) expect(html).toContain(said);
    expect(updated).toBe(0);
  });

  it("a new version of the app, with where to get it", () => {
    const html = renderToStaticMarkup(<NewVersionNote newer={{ version: "0.2.0", about: "Plugins that fit <b>your</b> goals.", page: "https://github.com/mixedbits/open-mente/releases/tag/v0.2.0" }} onDismiss={() => {}} />);
    expect(html).toContain("OpenMente 0.2.0 is out. Plugins that fit &lt;b&gt;your&lt;/b&gt; goals.");
    expect(html).toContain('href="https://github.com/mixedbits/open-mente/releases/tag/v0.2.0"');
  });
});
