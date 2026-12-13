import { ApiError, call, send } from "./http.ts";

export interface ArtworkLabel {
  title: string;
  artist: string | null;
  dateText: string | null;
  medium: string | null;
  credit: string;
  pageUrl: string | null;
}

export interface UploadedArtwork extends ArtworkLabel {
  id: string;
  image: string;
}

/** A work a tutor named (D89), as a source has it: its image (served by the gateway) and where it is from. Null: no source has it. */
export interface FoundArtwork {
  id: string;
  source: "aic" | "met" | "commons" | "upload";
  title: string;
  artist: string | null;
  dateText: string | null;
  credit: string;
  pageUrl: string | null;
  image: string;
}
export const findArtwork = (artist: string | null, title: string) =>
  send<{ artwork: FoundArtwork | null }>("POST", "/api/art/find", { title, artist }).then((r) => r.artwork);
export const listArt = (slug: string) => call<{ artworks: UploadedArtwork[] }>(`/api/goals/${encodeURIComponent(slug)}/art`).then((r) => r.artworks);

/** Add your own image (a lecture slide, a photo from a museum visit) with what you know about it. */
export async function uploadArt(slug: string, file: File, meta: { title: string; artist?: string; year?: number | null; medium?: string }) {
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new ApiError("Couldn't read that file."));
    reader.readAsDataURL(file);
  });
  return send<{ artwork: UploadedArtwork }>("POST", `/api/goals/${encodeURIComponent(slug)}/art`, { contentType: file.type, data, ...meta }).then((r) => r.artwork);
}
