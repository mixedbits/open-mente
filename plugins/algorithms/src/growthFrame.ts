import { beforeOf, blank, blankWords, captionOf, chart, growthWords, hasOrders, linesOf, nearest, ORDERS, readGrowth, said, sizesOf, timesOf, type Line, type Order } from "./growth.ts";
import { style } from "./style.ts";

const ORDER_NAMES: Record<Order, string> = { random: "Random", sorted: "Sorted", reversed: "Reversed" };
function made<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = ""): HTMLElementTagNameMap[K] {
  return Object.assign(document.createElement(tag), { textContent: text, className });
}

/** Draws a chart of how work grows. `keep` is told each time what it shows; `back` leads to the run it was opened from. */
export function showGrowth(root: HTMLElement, { dark, graded, block, kept, keep, back }: { dark: boolean; graded: boolean; block: string; kept: { n?: unknown; order?: unknown }; keep(state: { n: number; order: Order }, words: string): void; back?: ((at: { n: number; order: Order }) => void) | undefined }): { close(): void; remember(): void } {
  const growth = readGrowth(block);
  const sizes = sizesOf(growth);
  let order = hasOrders(growth) && ORDERS.includes(kept.order as Order) ? (kept.order as Order) : growth.order;
  let n = sizes.includes(kept.n as number) && kept.n !== 1 ? (kept.n as number) : sizes.at(-1)!;

  root.innerHTML = `<style>${style(dark)}</style><main class="growth"><header><h1>How the work grows</h1><p></p></header><div class="bar"></div>
    <div class="run"><div class="stage"><div></div></div><label class="sim-controls size"><span></span><input type="range" aria-label="n"></label></div>
    <div class="numbers"><table><thead></thead><tbody></tbody></table><details><summary>Every size</summary><div tabindex="0" role="region" aria-label="Every size"><table><thead></thead><tbody></tbody></table></div></details></div></main>`;
  const find = <E extends Element = HTMLElement>(at: string) => root.querySelector<E & HTMLElement>(at)!;
  find("header p").textContent = `${captionOf(growth)}.`;
  const board = find(".stage>div");
  // In a question that counts, what it shows may be what is asked.
  if (graded) {
    find(".bar").hidden = find(".numbers").hidden = true;
    board.innerHTML = blank(growth, Math.max(240, Math.min(900, Math.floor(board.clientWidth) || 480)), dark);
    board.firstElementChild!.setAttribute("role", "img");
    board.firstElementChild!.setAttribute("aria-label", blankWords(growth));
    find(".size").replaceWith(made("p", "The counts are shown outside of a question that is graded.", "say"));
    return { close() {}, remember() {} };
  }
  const slider = find<HTMLInputElement>("input");
  const start = sizes[0] === 1 ? 1 : 0;
  Object.assign(slider, { min: String(start), max: String(sizes.length - 1), step: "1" });

  const orders = ORDERS.map((each) => {
    const button = Object.assign(made("button", ORDER_NAMES[each]), { type: "button", onclick: () => ((order = each), draw(), remember()) });
    return button;
  });
  if (hasOrders(growth)) {
    const group = made("div", "", "modes");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "The order the numbers come in");
    group.append(...orders);
    find(".bar").append(group);
  }
  if (back) find(".bar").append(Object.assign(made("button", "Back to the steps"), { type: "button", onclick: () => back({ n, order }) }));
  find(".bar").hidden = !find(".bar").childElementCount;

  /** A line's name with a piece of the line before it. */
  const key = (line: Line) => {
    const cell = made("th");
    cell.scope = "row";
    const holder = made("span", "", "key");
    holder.innerHTML = `<svg viewBox="0 0 24 8" aria-hidden="true"><path d="M1 4H23" stroke="${line.stroke}" stroke-width="${line.isCurve ? 1.5 : 3}" ${line.dash ? `stroke-dasharray="${line.dash}"` : ""}/></svg>`;
    holder.append(line.name);
    cell.append(holder);
    return cell;
  };
  const head = (...names: string[]) => {
    const row = made("tr");
    row.append(...names.map((name) => Object.assign(made("th", name), { scope: "col" })));
    return row;
  };
  const cells = (...values: string[]) => values.map((value) => made("td", value));
  const draw = () => {
    const width = Math.max(240, Math.min(760, Math.floor(board.clientWidth) || 480));
    const lines = linesOf(growth, order, dark);
    const words = growthWords(growth, order, n);
    board.innerHTML = chart(growth, order, n, width, dark);
    board.firstElementChild!.setAttribute("role", "img");
    board.firstElementChild!.setAttribute("aria-label", words);
    orders.forEach((each, i) => each.setAttribute("aria-pressed", String(ORDERS[i] === order)));
    slider.value = String(sizes.indexOf(n));
    slider.setAttribute("aria-valuetext", `n = ${n}: ${lines.filter((line) => !line.isCurve).map((line) => `${line.name} ${said(line.at(n))}`).join(", ")}`);
    find(".size span").textContent = `n = ${n}`;
    const before = beforeOf(growth, n);
    find(".numbers>table thead").replaceChildren(head("", `n = ${before}`, `n = ${n}`, "Times"));
    find(".numbers>table tbody").replaceChildren(...lines.map((line) => {
      const row = made("tr");
      row.append(key(line), ...cells(said(line.at(before)), said(line.at(n)), timesOf(line, growth, n)));
      return row;
    }));
    find("details thead").replaceChildren(head("n", ...lines.map(({ name }) => name)));
    find("details tbody").replaceChildren(...sizes.map((size) => {
      const row = made("tr");
      row.append(Object.assign(made("th", String(size)), { scope: "row" }), ...cells(...lines.map((line) => said(line.at(size)))));
      return row;
    }));
  };
  const remember = () => keep({ n, order }, growthWords(growth, order, n));
  const go = (to: number) => {
    if (to === n) return;
    n = to;
    draw();
    remember();
  };
  slider.oninput = () => go(sizes[slider.valueAsNumber]!);
  const point = (event: MouseEvent) => {
    const { left, width } = board.getBoundingClientRect();
    const drawn = board.querySelector("svg")!.viewBox.baseVal.width;
    go(nearest(growth, ((event.clientX - left) * drawn) / width, drawn));
  };
  // Pressed, or dragged sideways: not on the way past with the mouse, nor in scrolling by.
  let from = { x: 0, y: 0 };
  board.onpointerdown = ({ clientX: x, clientY: y }) => (from = { x, y });
  board.onpointermove = (event) => {
    const [across, down] = [Math.abs(event.clientX - from.x), Math.abs(event.clientY - from.y)];
    if (event.buttons && across > 4 && across > down) point(event);
  };
  board.onclick = point;

  draw();
  let width = board.clientWidth;
  const watch = new ResizeObserver(() => {
    if (board.clientWidth === width) return;
    width = board.clientWidth;
    draw();
  });
  watch.observe(board);
  return { close: () => watch.disconnect(), remember };
}
