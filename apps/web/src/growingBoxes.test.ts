import { describe, expect, it } from "vitest";
import { fitToText, type Sizable } from "./growingBoxes.ts";
import { sendsOnEnter } from "./StopReply.tsx";

/** A box whose text needs `text` pixels, at least `own` tall (its rows), shown at most `cap` tall, with 2px borders. */
function box(text: number, own: number, cap = 400): Sizable {
  const b = {
    isConnected: true,
    style: { height: "", overflowY: "" },
    get clientHeight() {
      const set = b.style.height === "auto" ? own : parseFloat(b.style.height) - 2;
      return Math.min(Math.max(set, own), cap);
    },
    get offsetHeight() {
      return b.clientHeight + 2;
    },
    get scrollHeight() {
      return Math.max(text, b.clientHeight);
    },
  };
  return b;
}

describe("a text box that grows with its text (TI2)", () => {
  it("keeps its own size when the text fits, without a scroll bar", () => {
    const b = box(30, 60);
    fitToText(b);
    expect(b.style).toEqual({ height: "62px", overflowY: "hidden" });
  });

  it("grows to its text, borders included", () => {
    const b = box(150, 60);
    fitToText(b);
    expect(b.style).toEqual({ height: "152px", overflowY: "hidden" });
  });

  it("scrolls past the cap", () => {
    const b = box(900, 60, 400);
    fitToText(b);
    expect(b.style.overflowY).toBe("auto");
  });

  it("shrinks back when the text is cleared", () => {
    const b = box(300, 60);
    fitToText(b);
    expect(b.style.height).toBe("302px");
    const cleared = box(0, 60);
    cleared.style.height = "302px";
    fitToText(cleared);
    expect(cleared.style.height).toBe("62px");
  });

  it("leaves a box alone that isn't on the page or isn't laid out", () => {
    const off = { ...box(100, 60), isConnected: false };
    fitToText(off);
    expect(off.style.height).toBe("");
    const hidden = { isConnected: true, scrollHeight: 0, clientHeight: 0, offsetHeight: 0, style: { height: "", overflowY: "" } };
    fitToText(hidden);
    expect(hidden.style.overflowY).toBe("");
  });
});

describe("Enter in a chat box", () => {
  const key = (k: string, more: { shiftKey?: boolean; repeat?: boolean; composing?: boolean } = {}) => {
    let prevented = false;
    const e = { key: k, shiftKey: !!more.shiftKey, repeat: !!more.repeat, nativeEvent: { isComposing: !!more.composing }, preventDefault: () => void (prevented = true) };
    return { sends: sendsOnEnter(e), prevented: () => prevented };
  };
  it("sends on Enter, and makes a new line with Shift+Enter, while composing a word, or from a held key", () => {
    const enter = key("Enter");
    expect(enter.sends).toBe(true);
    expect(enter.prevented()).toBe(true);
    for (const e of [key("Enter", { shiftKey: true }), key("Enter", { composing: true }), key("Enter", { repeat: true }), key("a")]) {
      expect(e.sends).toBe(false);
      expect(e.prevented()).toBe(false);
    }
  });
});
