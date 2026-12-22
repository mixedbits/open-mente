/**
 * What the frame that shows a saved page (OV2, OV3; D135) and the app say to each other, by `postMessage`. The frame has
 * no origin of its own and holds a page anyone can have written: the app takes messages only from that frame's window,
 * and treats what they say as a claim. A message only offers buttons; none starts a model call.
 * (The web app has the same types in `apps/web/src/originalMessages.ts`.)
 */

/** A place in the frame, in its own pixels, from its top left corner as it is scrolled. */
export interface FrameRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** From the frame to the app. */
export type FromFrame = { om: 1 } & (
  | { type: "ready" }
  /** What is selected; "" when nothing is any more. At most 4,000 characters. */
  | { type: "selection"; text: string; rect: FrameRect | null }
  | { type: "scrolled" }
  | { type: "place"; seq: number; words: string; before: string; after: string }
  /** A link was clicked. It goes nowhere: the app offers to open it in the browser. */
  | { type: "link"; href: string }
  /** A mark was clicked or pointed at; null when the pointer has left it. */
  | { type: "mark"; id: number | null; rect: FrameRect | null; click: boolean }
  /** The answer to "find": whether the words are on the page where they can be seen. */
  | { type: "found"; seq: number; seen: boolean }
  /** Keys the app answers to while the frame has the focus. */
  | { type: "key"; key: "Escape" | "find" }
);

/** From the app to the frame. */
export type ToFrame = { om: 1 } & (
  /** The passages to mark, in place of any before. `note`: it has the learner's own words on it. */
  | { type: "marks"; marks: { id: number; quote: string; note: boolean; /** The bookmark: its own colour, told by its neighbours. */ bookmark?: boolean; context?: { before: string; after: string } }[] }
  /** Bring these words into view and point them out for a moment. */
  | { type: "where"; seq: number }
  | { type: "find"; seq: number; quote: string; top?: { before: string; after: string } }
);

/** The attribute that keeps a link's address, which the link itself has lost. */
export const LINK_ATTRIBUTE = "data-om-href";
