import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PluginList } from "./api.ts";
import { SettingsTabs } from "./app/SettingsTabs.tsx";
import { PluginRows } from "./PluginSettings.tsx";

const chess = { id: "chess", title: "Chess", about: "Boards to play on.", subjects: ["chess", "strategy"], parts: ["interactive figures", "how a subject is taught", "checks on what the models write"], version: "1.0.0", enabled: true, failing: false };
const rows = (list: Partial<PluginList>) => renderToStaticMarkup(<PluginRows list={{ plugins: [], refused: [], offers: [], ...list }} busy={false} onAdd={() => {}} onTurn={() => {}} onRemove={() => {}} />);

describe("Settings → Plugins", () => {
  it("is one of the settings' tabs", () => {
    expect(renderToStaticMarkup(<SettingsTabs view="plugins" learner="Ada" onView={() => {}} />)).toMatch(/aria-current="page">Plugins/);
  });

  it("says what each plugin is and does, with a switch and Remove", () => {
    const html = rows({ plugins: [chess] });
    for (const said of ["Chess", "version 1.0.0", "Boards to play on.", "Used in goals about chess, strategy. It adds interactive figures, how a subject is taught and checks on what the models write."]) expect(html).toContain(said);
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
    for (const said of ["Plugins you can add", "version 1.1.0 · 31 MB", 'aria-label="Add Chess"']) expect(html).toContain(said);
    expect(html).not.toContain("You have no plugins");
    const newer = rows({ plugins: [chess], offers: [{ ...offer, update: true }] });
    expect(newer).toContain('aria-label="Update Chess"');
    expect(newer).toContain("Version 1.1.0, 31 MB");
    expect(newer).not.toContain("Plugins you can add");
  });
});
