import type { Context } from "@openclaw/ai";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { BUILT_IN_PROVIDERS, type ProviderInfo } from "./providers.ts";

/**
 * Sending a PDF itself to a model that can read one (D133). `@openclaw/ai` carries text and images only, so the file
 * is added to the request it has made, just before it goes out (its `onPayload`), in the provider's own format.
 */

/** A PDF to send with a request, and what to ask when it goes with it. A model that isn't sent it gets the ordinary context. */
export interface AttachedPdf {
  name: string;
  /** The file, base64. */
  data: string;
  pages: number;
  /** The models that may be sent it ("provider/model"): no other is, whatever it can read. */
  readers: readonly string[];
  /** There is nothing to send in its place (a scan): only its readers are asked, and a refusal is an error. */
  only?: boolean;
  context: Context;
}

type PdfFile = Pick<AttachedPdf, "name" | "data">;

/** How one provider takes a PDF. */
interface PdfSupport {
  /** The most pages a request may hold. */
  maxPages: number;
  /** The request with the PDF in it, before the text of the user's message. */
  addTo: (payload: object, pdf: PdfFile) => object;
}

const dataUrl = ({ data }: PdfFile) => `data:application/pdf;base64,${data}`;

/** The user's message (the first one), changed; the others as they are. */
function changeAsked<M extends { role?: string }>(messages: M[], change: (m: M) => M): M[] {
  const asked = messages.findIndex((m) => m.role === "user");
  return messages.map((m, i) => (i === asked ? change(m) : m));
}

type Message = { role: string; content: string | object[] };
/** A message's parts; words on their own become a part of the kind given. */
const partsOf = (content: Message["content"], textType: string) => (typeof content === "string" ? [{ type: textType, text: content }] : content);

/** Claude: https://platform.claude.com/docs/en/build-with-claude/pdf-support */
function addToAnthropic(payload: object, pdf: PdfFile): object {
  const block = { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.data } };
  const { messages } = payload as { messages: Message[] };
  return { ...payload, messages: changeAsked(messages, (m) => ({ ...m, content: [block, ...partsOf(m.content, "text")] })) };
}

/** OpenAI's Responses API: https://developers.openai.com/api/docs/guides/file-inputs */
function addToOpenAI(payload: object, pdf: PdfFile): object {
  const file = { type: "input_file", filename: pdf.name, file_data: dataUrl(pdf) };
  const { input } = payload as { input: Message[] };
  return { ...payload, input: changeAsked(input, (m) => ({ ...m, content: [file, ...partsOf(m.content, "input_text")] })) };
}

/** Gemini: https://ai.google.dev/gemini-api/docs/document-processing */
function addToGoogle(payload: object, pdf: PdfFile): object {
  const file = { inlineData: { mimeType: "application/pdf", data: pdf.data } };
  const { contents } = payload as { contents: { role?: string; parts?: object[] }[] };
  return { ...payload, contents: changeAsked(contents, (m) => ({ ...m, parts: [file, ...(m.parts ?? [])] })) };
}

/**
 * OpenRouter: https://openrouter.ai/docs/guides/overview/multimodal/pdfs. "native": the model reads the file itself, or the
 * request fails. Left to choose, OpenRouter has another company read it, at a price of its own.
 */
function addToOpenRouter(payload: object, pdf: PdfFile): object {
  const file = { type: "file", file: { filename: pdf.name, file_data: dataUrl(pdf) } };
  const { messages } = payload as { messages: Message[] };
  return {
    ...payload,
    messages: changeAsked(messages, (m) => ({ ...m, content: [file, ...partsOf(m.content, "text")] })),
    plugins: [{ id: "file-parser", pdf: { engine: "native" } }],
  };
}

/** The providers that are sent PDFs, by id. */
const PDF_SUPPORT: Record<string, PdfSupport> = {
  // (600 pages for a model with a 1M-token window; which models have one isn't known here, so the lower limit holds for all.)
  anthropic: { maxPages: 100, addTo: addToAnthropic },
  google: { maxPages: 1000, addTo: addToGoogle },
  // (Neither publishes a limit in pages: kept to Claude's.)
  openai: { maxPages: 100, addTo: addToOpenAI },
  openrouter: { maxPages: 100, addTo: addToOpenRouter },
};

/**
 * Whether a model reads PDFs. Claude's and Gemini's do; for OpenRouter's, and for OpenAI's by their OpenRouter names, its
 * list of models says (null while that can't be had). A model nothing is known about doesn't.
 */
export async function readsPdfs(provider: string, model: string, openrouter: OpenRouterPrices | undefined): Promise<boolean | null> {
  if (provider === "anthropic") return /claude/i.test(model);
  if (provider === "google") return /gemini/i.test(model);
  // (Its own routers, like openrouter/auto, can pick any company's model: none could be named.)
  if (provider === "openrouter") return model.startsWith("openrouter/") ? false : ((await openrouter?.readsFiles(model)) ?? null);
  if (provider === "openai") return (await openrouter?.readsFiles(`openai/${model}`)) ?? null;
  return false;
}

/** The provider is asked at its own address, in its own format: not at another one set in the config under its name. */
function isAsBuiltIn(provider: ProviderInfo): boolean {
  const builtIn = BUILT_IN_PROVIDERS.find((p) => p.id === provider.id);
  return provider.baseUrl === builtIn?.baseUrl && provider.api === builtIn.api;
}

/**
 * How a provider takes a PDF of this many pages, or null when it can only be sent the text. The learner is told the
 * file goes to the provider by name, so it goes to no other address.
 */
export function pdfSupport(provider: ProviderInfo, pages: number): PdfSupport | null {
  const support = PDF_SUPPORT[provider.id];
  if (!support || pages > support.maxPages || !isAsBuiltIn(provider)) return null;
  return support;
}

/**
 * Errors after which the same model is asked again without the file: the request wasn't accepted (400), was too big
 * (413), or was over the account's tokens a minute (429), which a long PDF can be by itself where its text is not.
 */
const REFUSED = ["400", "413", "429"];

/** `code` is the status, or OpenAI's own word for the error ("context_length_exceeded"); then the status starts the message. */
export function isPdfRefusal(code: string | undefined, message: string): boolean {
  return REFUSED.some((status) => code === status || message.startsWith(`${status} `));
}
