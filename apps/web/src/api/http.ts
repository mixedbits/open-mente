export class ApiError extends Error {
  /** The response's status, where it was said (409: changed elsewhere). */
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

/** `signal` stops the request (a tutor's Stop). */
export async function call<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, {
    ...(body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    ...(signal ? { signal } : {}),
  });
  const data = (await res.json().catch((err: unknown) => {
    // Stopped while the answer was being read: a failure, not an empty answer.
    if (signal?.aborted) throw err;
    return {};
  })) as { message?: string };
  if (!res.ok) throw new ApiError(data.message ?? `Request failed (${res.status}).`);
  return data as T;
}

/**
 * A streamed reply's words as they come; with `replace`, the whole reply in place of what was shown so far (FE4: the
 * gateway sends that only when the reply it kept doesn't start with what it had sent).
 */
export type OnDelta = (text: string, replace?: boolean) => void;

/**
 * Read a server-sent-event stream from a POST response, calling onEvent(name, data) per event. Once a `done` event
 * has come, the reply is whole: a request stopped after it (Stop pressed just as the reply finished) isn't a failure.
 */
export async function readEvents(res: Response, onEvent: (name: string, data: unknown) => void): Promise<void> {
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError(data.message ?? `Request failed (${res.status}).`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let finished = false;
  for (;;) {
    const read = await reader.read().catch((err: unknown) => {
      if (finished) return { value: undefined, done: true as const };
      throw err;
    });
    const { value, done } = read;
    if (done) break;
    buffer += value;
    let split: number;
    while ((split = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      const name = /^event: (.+)$/m.exec(frame)?.[1];
      const data = /^data: (.+)$/m.exec(frame)?.[1];
      if (name === "done") finished = true;
      if (name && data) onEvent(name, JSON.parse(data));
    }
  }
}

export async function send<T>(method: "PUT" | "POST", path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body), ...(signal ? { signal } : {}) });
  const data = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new ApiError(data.message ?? `Request failed (${res.status}).`);
  return data as T;
}

export async function sendAs<T>(method: "PUT" | "POST" | "PATCH" | "DELETE", path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new ApiError(data.message ?? `Request failed (${res.status}).`, res.status);
  return data as T;
}
