import { useEffect, useState } from "react";
import * as api from "../api.ts";
import type { View } from "./views.ts";

/** The pages behind the sidebar's gear (SN2): the learner shown, then the app's own. */
export type SettingsView = Extract<View, "profile" | "usage" | "models" | "prompts" | "plugins">;

export function isSettings(view: View): view is SettingsView {
  return view === "profile" || view === "usage" || view === "models" || view === "prompts" || view === "plugins";
}

/** The tabs above each settings page. `learner`: what the learner's own tab is called. */
export function SettingsTabs({ view, learner, onView }: { view: SettingsView; learner: string; onView: (v: SettingsView) => void }) {
  const tabs: { view: SettingsView; label: string }[] = [
    { view: "profile", label: learner },
    { view: "usage", label: "Usage & cost" },
    { view: "models", label: "Model" },
    { view: "prompts", label: "Prompts" },
    { view: "plugins", label: "Plugins" },
  ];
  return (
    <div className="settings-bar">
      <nav className="segmented" aria-label="Settings">
        {tabs.map((t) => (
          <button key={t.view} type="button" className={t.view === view ? "active" : ""} aria-current={t.view === view ? "page" : undefined} onClick={() => onView(t.view)}>
            {t.label}
          </button>
        ))}
      </nav>
      <AppVersion />
    </div>
  );
}

/** Which OpenMente this is. */
function AppVersion() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    api.appVersion().then(setVersion, () => undefined);
  }, []);
  return version && <span className="hint">OpenMente {version}</span>;
}
