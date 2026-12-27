/** One calculation per table at a time. A newer step replaces queued work.
 * Replies belong only to the step and connected frame that requested them. */
export function background(ask: (data: unknown) => Promise<unknown>) {
  let version = 0;
  let busy = false;
  let pending: (() => Promise<void>) | undefined;
  async function run() {
    if (busy || !pending) return;
    busy = true;
    const start = pending;
    pending = undefined;
    try {
      await start();
    } finally {
      busy = false;
      void run();
    }
  }
  return (node: Pick<Node, "isConnected">, block: string, step: number, words: string, save: (words: string) => void) => {
    const at = ++version;
    pending = undefined;
    if (!block) return;
    setTimeout(() => {
      if (at !== version || !node.isConnected) return;
      pending = async () => {
        if (!node.isConnected || at !== version) return;
        const answer = await ask({ action: "solve", block, step }).catch(() => null);
        if (at !== version || !node.isConnected || typeof answer !== "string") return;
        const combined = words + " " + answer;
        const current = words.split(" Last hands,")[0]!;
        const short = current + " " + answer;
        if (combined.length <= 2000) save(combined);
        else if (short.length <= 2000) save(short);
      };
      void run();
    }, 450);
  };
}
