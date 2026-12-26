import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { addPlugin, type PluginList } from "./api.ts";
import { SettingsTabs } from "./app/SettingsTabs.tsx";
import { PluginRows } from "./PluginSettings.tsx";

const chess = { id: "chess", title: "Chess", about: "Boards to play on.", subjects: ["chess", "strategy"], parts: ["interactive figures", "how a subject is taught", "checks on what the models write"], version: "1.0.0", enabled: true, failing: false };
const rows = (list: Partial<PluginList>, adding: Record<string, number> = {}) => renderToStaticMarkup(<PluginRows list={{ plugins: [], refused: [], offers: [], adding: {}, ...list }} adding={adding} busy={false} onAdd={() => {}} onTurn={() => {}} onRemove={() => {}} />);

describe("Settings → Plugins", () => {
  it("is one of the settings' tabs", () => {
    expect(renderToStaticMarkup(<SettingsTabs view="plugins" learner="Ada" onView={() => {}} />)).toMatch(/aria-current="page">Plugins/);
  });

  it("says what each plugin is and does, with a switch and Remove", () => {
    const html = rows({ plugins: [chess] });
    for (const said of ["Chess", "1.0.0", "Boards to play on.", "Used in goals about chess, strategy. It adds interactive figures, how a subject is taught and checks on what the models write."]) expect(html).toContain(said);
    expect(html).toMatch(/<input[^>]*role="switch"[^>]*>/);
    expect(/<input[^>]*>/.exec(html)![0]).toContain('aria-label="Chess"');
    expect(/<input[^>]*>/.exec(html)![0]).toContain("checked");
    expect(html).toContain('aria-label="Remove Chess"');
    expect(rows({ plugins: [{ ...chess, enabled: false, failing: true }] })).not.toContain("failed several times");
    expect(rows({ plugins: [{ ...chess, failing: true }] })).toContain("failed several times");
  });

  it("names what was refused and why, with nothing to run it anyway", () => {
    const html = rows({ refused: [{ id: "fake", name: "Fake", message: "This isn't an official OpenMente plugin." }] });
    expect(html).toContain("isn&#x27;t an official OpenMente plugin");
    expect(html).toContain('aria-label="Remove Fake"');
    expect(html).not.toContain("switch");
    expect(rows({})).toContain("You have no plugins");
  });

  it("offers what there is to add with its size, and a newer version beside what is here", () => {
    const offer = { id: "chess", title: "Chess", about: "Boards to play on.", subjects: ["chess"], version: "1.1.0", size: 31_400_000, update: false };
    const html = rows({ offers: [offer] });
    for (const said of ["Plugins you can add", "1.1.0 · 31 MB", 'aria-label="Add Chess"']) expect(html).toContain(said);
    expect(html).not.toContain("You have no plugins");
    const newer = rows({ plugins: [chess], offers: [{ ...offer, update: true }] });
    expect(newer).toContain('aria-label="Update Chess"');
    expect(newer).toMatch(/Version 1\.1\.0 is out.*31 MB/);
    expect(newer).not.toContain("Plugins you can add");
  });

  it("shows how far a download is, for a new plugin and for an update, and leaves the others as they are", () => {
    const offer = { id: "chess", title: "Chess", about: "Boards to play on.", subjects: ["chess"], version: "1.1.0", size: 31_400_000, update: false };
    const html = rows({ offers: [offer, { ...offer, id: "go", title: "Go" }] }, { chess: 15_700_000 });
    expect(html).toMatch(/role="progressbar" aria-label="Adding Chess" aria-valuenow="50"/);
    expect(html).toContain("50% of 31 MB");
    expect(html).not.toContain('aria-label="Add Chess"');
    expect(html).toContain('aria-label="Add Go"');
    const updating = rows({ plugins: [chess], offers: [{ ...offer, update: true }] }, { chess: 31_400_000 });
    expect(updating).toContain('aria-label="Updating Chess"');
    expect(updating).toContain("Installing…");
    expect(updating).toMatch(/<button[^>]*aria-label="Remove Chess"[^>]*disabled|<button[^>]*disabled[^>]*aria-label="Remove Chess"/);
  });

  it("asks once for a plugin that is being added, however often the page is opened meanwhile", async () => {
    const fetched = vi.fn(async () => Response.json({ plugins: [], refused: [], offers: [], adding: {} }));
    vi.stubGlobal("fetch", fetched);
    vi.stubGlobal("window", new EventTarget());
    try {
      await Promise.all([addPlugin("chess"), addPlugin("chess")]);
      expect(fetched).toHaveBeenCalledTimes(1);
      await addPlugin("chess");
      expect(fetched).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
