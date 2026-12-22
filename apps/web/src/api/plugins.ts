import type { WidgetView } from "@openmente/plugin-sdk";
import { call } from "./http.ts";

/** How a plugin's figure is shown now; null when the text isn't one. */
export const getWidget = (block: string) => call<{ widget: WidgetView | null }>("/api/widget", { block }).then((r) => r.widget);
