/** A photo can't be larger than this when it is sent; the longest side it is made smaller to; and how small it may get before it is refused. */
const PHOTO_BYTES = 900_000;
const PHOTO_SIDE = 1800;
/** How large a photo may be, and the sides and qualities tried in turn to make it fit. */
interface PhotoSize {
  bytes: number;
  steps: readonly (readonly [number, number])[];
}
const SENT: PhotoSize = { bytes: PHOTO_BYTES, steps: [[PHOTO_SIDE, 0.82], [PHOTO_SIDE, 0.6], [1280, 0.6], [1024, 0.5]] };
/** A page kept in the notebook (PT2): smaller, as a picture pasted into a note is, so a note holds several pages. */
export const NOTE_PAGE: PhotoSize = { bytes: 375_000, steps: [[1400, 0.72], [1400, 0.6], [1200, 0.55], [1024, 0.5]] };
/**
 * A photo as it is sent: drawn smaller on this phone and saved again as a JPEG, which makes it
 * quick to send and leaves out everything the camera stored with it (where it was taken, the
 * phone's model).
 */
export async function shrink(file: File, size: PhotoSize = SENT): Promise<Uint8Array> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((done, fail) => {
      const el = new Image();
      el.onload = () => done(el);
      el.onerror = () => fail(new Error("That file isn't a picture this phone can open."));
      el.src = url;
    });
    for (const [side, quality] of size.steps) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("This phone's browser couldn't prepare the photo.");
      // A white page behind it: a picture with see-through parts would turn black as a JPEG.
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
      if (blob && blob.size <= size.bytes) return new Uint8Array(await blob.arrayBuffer());
    }
    throw new Error("That photo is too large to send. Take it closer to the page.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
