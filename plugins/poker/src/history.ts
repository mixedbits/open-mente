import type { Reply } from "./play-table.ts";

/** A hand as it is kept for good: its number in the session, its code, what it won, and what the coach noted. */
export type Finished = NonNullable<Reply["finished"]>;
export interface Session {
  id: string;
  /** When its last hand was kept. */
  at: string;
  /** The last one first. */
  hands: Finished[];
}
interface Records {
  record(id: string, data: unknown): void;
  records(): Promise<{ id: string; at: string; data: unknown }[]>;
}
/** A record holds 40,000 characters: a long session is kept in more than one. */
const A_RECORD = 40;

const isFinished = (hand: unknown): hand is Finished => {
  const { n, code, net, decisions } = (hand ?? {}) as Finished;
  return Number.isInteger(n) && typeof code === "string" && code.length <= 600 && Number.isInteger(net) && typeof decisions === "string";
};

/** The hands played, by session, as the app keeps them. Each change reads what is there first: another page may have added to it. */
export function history(app: Records) {
  const chunkOf = (id: string, n: number) => `${id}-${Math.floor((n - 1) / A_RECORD)}`;
  const write = (id: string, hands: Finished[]) => app.record(id, hands.length ? { hands } : null);
  // The app answers once what was written before is kept.
  const read = async () => {
    const found = (await app.records()).flatMap(({ id, at, data }) => {
      const hands = (data as { hands?: unknown } | null)?.hands;
      return /^[a-z0-9]{1,12}-\d+$/.test(id) && Array.isArray(hands) ? [{ id, at, hands: hands.filter(isFinished) }] : [];
    });
    return found.toSorted((a, b) => b.at.localeCompare(a.at));
  };
  // One change after another, so that none is lost.
  let last: Promise<unknown> = Promise.resolve();
  const change = <T>(act: () => Promise<T>): Promise<T> => {
    const done = last.then(act, act);
    last = done.catch(() => {});
    return done;
  };
  return {
    /** Keeps a hand that is over; with none, takes back the one of that number. */
    keep: (session: string, n: number, hand?: Finished) =>
      change(async () => {
        const id = chunkOf(session, n);
        const hands = (await read()).find((each) => each.id === id)?.hands ?? [];
        const known = hands.find((each) => each.n === n);
        if (JSON.stringify(known) === JSON.stringify(hand)) return;
        write(id, [...hands.filter((each) => each.n !== n), ...(hand ? [hand] : [])].toSorted((a, b) => b.n - a.n));
      }),
    /** The last played first. */
    sessions: () =>
      change(async (): Promise<Session[]> => {
        const all = new Map<string, Session>();
        for (const { id: chunk, at, hands } of await read()) {
          const id = chunk.slice(0, chunk.lastIndexOf("-"));
          const known = all.get(id);
          if (known) known.hands.push(...hands);
          else all.set(id, { id, at, hands: [...hands] });
        }
        for (const { hands } of all.values()) hands.sort((a, b) => b.n - a.n);
        return [...all.values()].filter(({ hands }) => hands.length);
      }),
    remove: (session: string) =>
      change(async () => {
        for (const { id } of await read()) if (id.startsWith(session + "-")) write(id, []);
      }),
  };
}
