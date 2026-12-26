import { call, send } from "./http.ts";

export interface ProviderSummary {
  id: string;
  label: string;
  kind: "api-key" | "local";
  blurb: string;
  keyUrl?: string;
  /** Where the app that runs its models is. */
  appUrl?: string;
  /** Models to choose from without knowing them, the one we suggest first. */
  suggested: { id: string; label: string; note: string }[];
  /** A local server that may ask for a key of its own. */
  keyOptional?: boolean;
  /** Ollama: how long it keeps a model loaded after each request, as saved ("" for its own setting). Absent: not offered. */
  keepAlive?: string;
  /** Ollama: whether its models think before they answer (false once turned off). Absent: not offered. */
  thinking?: boolean;
  baseUrl: string;
  hasKey: boolean;
}

export interface SetupState {
  configured: boolean;
  primary: string | null;
  fallbacks: string[];
  roles?: Partial<Record<"planner" | "tutor" | "grader" | "drill", string>>;
  providers: ProviderSummary[];
  configError?: string;
}

export interface ModelOption {
  id: string;
  label: string;
  recommended?: boolean;
}

export interface Detection {
  provider: string;
  found: string;
  models?: ModelOption[];
}

export interface Connection {
  provider: string;
  apiKey?: string;
  baseUrl?: string;
  /** Ollama's keep_alive; empty: none is sent. */
  keepAlive?: string;
  /** Ollama: false asks its models not to think before they answer. */
  thinking?: boolean;
}

export const getState = () => call<SetupState>("/api/setup/state");
export const detect = () => call<{ detected: Detection[] }>("/api/setup/detect").then((r) => r.detected);
/** The models a provider offers; `kept`: the key and address typed worked, and were saved. */
export const listModels = (conn: Connection) => call<{ models: ModelOption[]; kept: boolean }>("/api/setup/models", conn);
export const save = (conn: Connection & { model: string; fallbacks?: string[] }) => call<SetupState>("/api/setup/save", conn);

export type TestEvent =
  | { type: "thinking" }
  | { type: "delta"; text: string }
  | { type: "done"; ms: number }
  | { type: "error"; message: string };

/** Streams the verification completion (server-sent events over a POST). */
export async function testModel(
  conn: Connection & { model: string },
  onEvent: (e: TestEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch("/api/setup/test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(conn),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    onEvent({ type: "error", message: data.message ?? `Request failed (${res.status}).` });
    return;
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let split: number;
    while ((split = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      const event = /^event: (.+)$/m.exec(frame)?.[1];
      const data = /^data: (.+)$/m.exec(frame)?.[1];
      if (event && data) onEvent({ type: event, ...JSON.parse(data) } as TestEvent);
    }
  }
}

export interface AvailableModel {
  ref: string;
  label: string;
  provider: string;
  recommended: boolean;
  /** How long it can be asked to think, and what it does when it isn't asked. Absent: it can't be. */
  thinking?: { levels: ThinkingLevel[]; usual?: string };
}

export type ThinkingLevel = "none" | "low" | "medium" | "high";
export type Role = "planner" | "tutor" | "grader" | "drill";

export const getRoles = () => call<{ primary: string | null; roles: Partial<Record<Role, string>>; thinking: Record<string, ThinkingLevel>; available: AvailableModel[] }>("/api/setup/roles");
export const saveRoles = (roles: Partial<Record<Role, string | null>> & { thinking?: Record<string, ThinkingLevel | null> }) => send<SetupState>("PUT", "/api/setup/roles", roles);
