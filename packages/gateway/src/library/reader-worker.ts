/**
 * Finds the article in one page (`extractArticle`), then ends. Finding it is work that can't be paused, and a page can be
 * made to make it last for minutes: here, the gateway goes on answering meanwhile, and stops it when its time is up
 * (`readArticle`).
 */
import { parentPort, workerData } from "node:worker_threads";
import { extractArticle, ReaderError } from "./reader.ts";

const port = parentPort!;
const { html, url } = workerData as { html: string; url: string };
try {
  port.postMessage({ article: extractArticle(html, url) });
} catch (err) {
  // Anything else (the stack run out, say) is a page that can't be read: the gateway says so.
  port.postMessage({ problem: err instanceof ReaderError ? err.message : null });
}
