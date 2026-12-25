type Child = Node | string | null | false | undefined;
type Props = Record<string, unknown>;

/** Builds an element. Text is always inserted as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else if (k in el && !k.includes("-") && k !== "list") (el as unknown as Props)[k] = v;
    else el.setAttribute(k, String(v));
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== false && c !== undefined));
  return el;
}
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const PATHS: Record<string, string> = {
  up: "M12 19V5M6 11l6-6 6 6", down: "M12 5v14M6 13l6 6 6-6", close: "M6 6l12 12M18 6L6 18", fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  link: "M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1.300 1.300M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1.300-1.300",
};
export function icon(name: string) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.classList.add("icon");
  path.setAttribute("d", PATHS[name]); svg.append(path);
  return svg;
}
export const iconButton = (name: string, label: string, onclick: () => void, props: Props = {}) => h("button", { type: "button", class: "icon-button", title: label, "aria-label": label, onclick, ...props }, icon(name));

const ALLOWED = new Set(["TABLE", "TBODY", "THEAD", "TR", "TH", "TD", "P", "B", "STRONG", "I", "EM", "UL", "OL", "LI", "BR", "A", "H1", "H2", "H3", "SUB", "SUP"]);
/** Copies the map service's own information text, keeping only harmless tags and web links. */
export function safeHtml(html: string): DocumentFragment {
  const out = document.createDocumentFragment();
  const copy = (from: Node, to: Node) => from.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) return void to.appendChild(document.createTextNode(n.textContent ?? ""));
    if (!(n instanceof Element) || ["STYLE", "SCRIPT", "TITLE", "HEAD"].includes(n.tagName)) return;
    if (!ALLOWED.has(n.tagName)) return copy(n, to);
    const el = document.createElement(/^H[123]$/.test(n.tagName) ? "h4" : n.tagName);
    if (n.tagName === "A") {
      const href = n.getAttribute("href")?.trim() ?? "";
      if (!/^https?:\/\//i.test(href)) return copy(n, to);
      Object.assign(el, { href, target: "_blank", rel: "noopener noreferrer" });
    }
    if (n.tagName === "TH") el.setAttribute("scope", "row");
    copy(n, el); to.appendChild(el);
  });
  copy(new DOMParser().parseFromString(html, "text/html").body, out);
  // The service sometimes puts text straight inside a list, which screen readers cannot announce properly.
  for (const list of out.querySelectorAll("ul, ol")) {
    for (const n of [...list.childNodes]) if (!(n instanceof HTMLLIElement)) { if (n.textContent?.trim()) n.replaceWith(h("li", {}, n.cloneNode(true))); else n.remove(); }
    if (!list.childNodes.length) list.remove();
  }
  return out;
}
