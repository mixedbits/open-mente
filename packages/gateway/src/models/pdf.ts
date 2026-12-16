import type { Context } from "@openclaw/ai";
import type { ProviderInfo } from "./providers.ts";

/**
 * Sending a PDF itself to a model that can read one (D133). `@openclaw/ai` carries text and images only, so the file
 * is added to the request it has made, just before it goes out (its `onPayload`), in the provider's own format.
 */

/** A PDF to send with a request, and what to ask when it goes with it. A model that can't read PDFs is sent the ordinary context. */
export interface AttachedPdf {
  /** The file, base64. */
  data: string;
  pages: number;
  context: Context;
}

/** How one provider takes a PDF. */
interface PdfSupport {
  /** The most pages a request may hold. */
  maxPages: number;
  /** The request with the PDF in it. */
  addTo: (payload: object, data: string) => object;
}

type AnthropicPayload = { messages: { role: string; content: string | object[] }[] };

/** Claude's own block for a PDF, put before the text of the user's message. */
function addToAnthropic(payload: object, data: string): object {
  const { messages } = payload as AnthropicPayload;
  const block = { type: "document", source: { type: "base64", media_type: "application/pdf", data } };
  const asked = messages.findIndex((m) => m.role === "user");
  return {
    ...payload,
    messages: messages.map((m, i) => {
      if (i !== asked) return m;
      const content = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
      return { ...m, content: [block, ...content] };
    }),
  };
}

/** The providers that are sent PDFs, by id. */
const PDF_SUPPORT: Record<string, PdfSupport> = {
  // (600 pages for a model with a 1M-token window; which models have one isn't known here, so the lower limit holds for all.)
  anthropic: { maxPages: 100, addTo: addToAnthropic },
};

/** How a provider takes a PDF of this many pages, or null when it can only be sent the text. */
export function pdfSupport(provider: ProviderInfo, pages: number): PdfSupport | null {
  const support = PDF_SUPPORT[provider.id];
  if (!support || pages > support.maxPages) return null;
  return support;
}

/**
 * Errors after which the same model is asked again without the file: the request wasn't accepted (400), was too big
 * (413), or was over the account's tokens a minute (429), which a long PDF can be by itself where its text is not.
 */
const REFUSED = new Set(["400", "413", "429"]);

export function isPdfRefusal(code: string | undefined): boolean {
  return code !== undefined && REFUSED.has(code);
}
