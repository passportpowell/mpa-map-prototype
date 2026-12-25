import "@fontsource/atkinson-hyperlegible-next/400.css";
import "@fontsource/atkinson-hyperlegible-next/600.css";
import "@fontsource/atkinson-hyperlegible-next/700.css";
import "./style.css";
import { toLonLat } from "ol/proj";
import { allLayers, loadConfig, loadSites, store, type LayerConfig, type Site } from "./config";
import { distanceKm, MAX_POINTS, parseList, parsePoint, toDms, type Point } from "./coords";
import { $, h, iconButton, safeHtml } from "./dom";
import { createMap, lengthText } from "./map";
import { decodeView, encodeView } from "./share";
import { boxAround, boxOver, equalsFilter, filterParams, getFeatures, inBatches, infoUrl, layersForSite, legendUrl, optionLabel, optionValue, toMercator, type Choices, type Feature } from "./wms";

const [{ config, state: configState }, sites] = await Promise.all([loadConfig(), loadSites()]);
const layers = allLayers(config), byId = new Map(layers.map((l) => [l.id, l]));
const boundaries = [...new Set(sites.map((s) => s.layer))].filter((id) => byId.has(id));
const siteKey = (s: Site) => `${s.layer}|${s.code ?? s.name}`;
const map = createMap($("map"), config.wms);

/** Layers on the map, top one first. */
let shown: { layer: LayerConfig; opacity: number }[] = layers.filter((l) => l.visible).map((layer) => ({ layer, opacity: layer.opacity }));
let choices: Record<string, Choices> = {};
let selected: Site | null = null;
let points: Point[] = [];

const say = (text: string) => { $("status").textContent = text; };
const chosenCount = (id: string) => Object.values(choices[id] ?? {}).reduce((n, v) => n + v.length, 0);
const paramsFor = (l: LayerConfig) => filterParams(l.filters, choices[l.id] ?? {});

function draw() {
  map.show(shown.map(({ layer, opacity }) => ({ id: layer.id, opacity, params: { ...paramsFor(layer) } })));
  for (const box of document.querySelectorAll<HTMLInputElement>("#panel-layers input[data-layer]")) box.checked = shown.some((s) => s.layer.id === box.dataset.layer);
  $("tab-key").textContent = `Key and filters (${shown.length})`;
}
function toggle(layer: LayerConfig, on: boolean) {
  shown = shown.filter((s) => s.layer !== layer);
  if (on) shown.unshift({ layer, opacity: layer.opacity });
  draw(); drawKey();
}

// ---- Layers ----
function layerRow(l: LayerConfig) {
  const id = `layer-${l.id}`;
  return h("li", {},
    h("div", { class: "row" },
      h("input", { type: "checkbox", id, "data-layer": l.id, onchange: (e: Event) => toggle(l, (e.target as HTMLInputElement).checked) }),
      h("label", { htmlFor: id }, l.title),
      l.extent && iconButton("fit", `Zoom to ${l.title}`, () => map.fit(l.extent!))),
    h("details", { class: "about-layer" }, h("summary", { "aria-label": `About this layer: ${l.title}` }, "About this layer"),
      h("p", {}, l.description || "No description supplied."),
      h("p", { class: "links" }, l.metadata && h("a", { href: l.metadata, target: "_blank", rel: "noopener noreferrer" }, "Source and conditions of use"), l.download && l.download !== l.metadata && h("a", { href: l.download, target: "_blank", rel: "noopener noreferrer" }, "Download the data"))));
}
function drawLayers() {
  const find = h("input", { type: "search", id: "layer-find", placeholder: "For example, reef", oninput: () => {
    const q = find.value.trim().toLowerCase();
    for (const g of groups) {
      let any = false;
      g.querySelectorAll<HTMLElement>("li").forEach((li) => { const hit = li.textContent!.toLowerCase().includes(q); li.hidden = !hit; any ||= hit; });
      g.hidden = !any; if (q) g.open = any;
    }
    none.hidden = groups.some((g) => !g.hidden);
  } });
  const groups = config.groups.map((g, i) => h("details", { class: "group", open: i === 0 }, h("summary", {}, h("span", {}, g.title), h("span", { class: "count" }, String(g.layers.length))), h("ul", {}, ...g.layers.map(layerRow))));
  const none = h("p", { class: "hint", hidden: true }, "No layer matches. Try a shorter word.");
  $("panel-layers").replaceChildren(h("div", { class: "field" }, h("label", { htmlFor: "layer-find" }, "Find a layer"), find), ...groups, none);
}

// ---- Key and filters ----
function filterBox(l: LayerConfig) {
  return l.filters.map((f) => {
    const picked = () => choices[l.id]?.[f.attribute] ?? [];
    const set = (values: string[]) => { choices = { ...choices, [l.id]: { ...choices[l.id], [f.attribute]: values } }; draw(); title(); $("clear-filters").hidden = !shown.some((s) => chosenCount(s.layer.id)); };
    const summary = h("summary"), title = () => { summary.textContent = picked().length ? `${f.label}: ${picked().length} chosen` : `Filter by ${f.label.toLowerCase()}`; };
    title();
    const list = h("ul", { class: "options" }, ...f.options.map((o, i) => {
      const id = `f-${l.id}-${f.attribute}-${i}`;
      return h("li", {}, h("input", { type: "checkbox", id, checked: picked().includes(optionValue(o)), onchange: (e: Event) => set((e.target as HTMLInputElement).checked ? [...picked(), optionValue(o)] : picked().filter((v) => v !== optionValue(o))) }), h("label", { htmlFor: id }, optionLabel(o)));
    }));
    return h("details", { class: "filter", open: picked().length > 0 }, summary, h("p", { class: "hint" }, "Shows areas matching any ticked item."), list);
  });
}
function drawKey(focus?: string) {
  const move = (i: number, by: number) => { const id = shown[i].layer.id, x = shown.splice(i, 1)[0]; shown.splice(i + by, 0, x); draw(); drawKey(`${by < 0 ? "up" : "down"}-${id}`); };
  const items = shown.map((s, i) => {
    const { layer: l } = s, range = `o-${l.id}`, value = h("output", { htmlFor: range }, `${Math.round(s.opacity * 100)}%`);
    return h("li", { class: "key" },
      h("div", { class: "row" }, h("h3", {}, l.title),
        iconButton("up", `Move ${l.title} up`, () => move(i, -1), { disabled: i === 0, id: `up-${l.id}` }), iconButton("down", `Move ${l.title} down`, () => move(i, 1), { disabled: i === shown.length - 1, id: `down-${l.id}` }), iconButton("close", `Remove ${l.title}`, () => toggle(l, false))),
      h("img", { src: legendUrl(config.wms, l), alt: `Key for ${l.title}`, class: "legend", loading: "lazy", onerror: (e: Event) => (e.target as HTMLElement).replaceWith(h("p", { class: "hint" }, "The map service did not supply a key for this layer.")) }),
      h("div", { class: "opacity" }, h("label", { htmlFor: range }, "Strength"), h("input", { type: "range", id: range, min: "10", max: "100", step: "10", value: String(s.opacity * 100), oninput: (e: Event) => { s.opacity = Number((e.target as HTMLInputElement).value) / 100; value.textContent = `${Math.round(s.opacity * 100)}%`; draw(); } }), value),
      ...filterBox(l));
  });
  $("panel-key").replaceChildren(
    h("div", { class: "actions" },
      h("button", { type: "button", id: "clear-filters", hidden: !shown.some((s) => chosenCount(s.layer.id)), onclick: () => { choices = {}; draw(); drawKey(); say("All filters cleared."); } }, "Clear filters"),
      h("button", { type: "button", onclick: () => reset() }, "Reset the map")),
    items.length ? h("ol", { class: "keys" }, ...items) : h("p", { class: "hint" }, "No layers are on. Turn some on in the Layers tab."));
  if (focus) { const b = $<HTMLButtonElement>(focus); (b.disabled ? $(focus.startsWith("up") ? focus.replace("up", "down") : focus.replace("down", "up")) : b).focus(); }
}
function reset() {
  shown = layers.filter((l) => l.visible).map((layer) => ({ layer, opacity: layer.opacity })); choices = {}; points = []; $<HTMLInputElement>("search").value = "";
  closeDetails(); map.setPins([], false); setMeasure(false); map.home(); draw(); drawKey(); drawPoints(); say("Map reset.");
}

// ---- Details ----
function openDetails(title: string, ...body: (Node | string | null | false | undefined)[]) {
  $("about-panel").hidden = true; $("about").setAttribute("aria-expanded", "false");
  const d = $("details"); d.hidden = false;
  d.replaceChildren(h("div", { class: "row head" }, h("h2", {}, title), iconButton("close", "Close details", closeDetails)), ...body.filter((b): b is Node | string => Boolean(b)));
  d.scrollTop = 0;
}
function closeDetails() { $("details").hidden = true; selected = null; map.highlight([]); }

const siteFieldFor = (s: Site): [string, string] => (s.code ? ["site_code", s.code] : ["equiv_site", s.name]);
const siteRequest = (s: Site, format: string) => { const [k, v] = siteFieldFor(s); return { wms: config.wms, layers: [s.layer], box: boxOver(s.extent), buffer: 50, count: 1, format, extra: { cql_filter: equalsFilter(k, v) } }; };

async function selectSite(s: Site, zoom: boolean, back?: () => void) {
  selected = s;
  if (byId.has(s.layer) && !shown.some((x) => x.layer.id === s.layer)) toggle(byId.get(s.layer)!, true);
  if (zoom) map.fit(s.extent);
  const info = h("div", { class: "service-text", "aria-busy": "true" }, h("p", { class: "hint" }, "Loading details…")), relevant = h("div", { class: "relevant", role: "status" });
  const find = h("button", { type: "button", class: "primary", onclick: async () => {
    find.disabled = true; relevant.replaceChildren(h("p", { class: "hint" }, "Checking every layer for this area…"));
    const { found, failed } = await layersForSite(config.wms, layers, s);
    find.disabled = false;
    if (selected !== s) return;
    for (const l of [...found].reverse()) if (!shown.some((x) => x.layer === l)) shown.unshift({ layer: l, opacity: l.opacity });
    draw(); drawKey();
    relevant.replaceChildren(
      h("p", {}, found.length ? `${found.length} ${found.length === 1 ? "layer has" : "layers have"} records for this area and ${found.length === 1 ? "is" : "are"} now on the map:` : "No mapped habitats, species, geology or management measures were found for this area. Those maps cover offshore sites only."),
      found.length ? h("ul", {}, ...found.map((l) => h("li", {}, l.title))) : "",
      failed ? h("p", { class: "problem" }, `${failed} ${failed === 1 ? "layer" : "layers"} could not be checked. Try again in a minute.`) : "");
  } }, "Show everything mapped here");
  openDetails(s.name, back && h("button", { type: "button", class: "text", onclick: back }, "Back to the list"), h("p", { class: "lead" }, s.type), h("div", { class: "actions" }, find, h("button", { type: "button", onclick: () => map.fit(s.extent) }, "Zoom to area")), relevant, info);
  const [shape, text] = await Promise.allSettled([getFeatures(siteRequest(s, "application/json")), fetch(infoUrl(siteRequest(s, "text/html")), { signal: AbortSignal.timeout(20_000) }).then((r) => r.text())]);
  if (selected !== s) return;
  if (shape.status === "fulfilled") map.highlight(shape.value);
  info.removeAttribute("aria-busy");
  if (text.status === "fulfilled" && !text.value.includes("ServiceException")) info.replaceChildren(safeHtml(text.value));
  else info.replaceChildren(h("p", { class: "problem" }, "The map service did not send details. Close this panel and try again."));
}

const siteFor = (layer: string, f: Feature) => sites.find((s) => s.layer === layer && (s.code ? s.code === f.properties.site_code : s.name === (f.properties.equiv_site ?? f.properties.site_name)));

let asked = 0;
async function identify(at: number[]) {
  const ticket = ++asked, box = boxAround(at, map.metresPerPixel());
  say("Checking what is here…");
  const results = await inBatches(shown, 6, async ({ layer }) => {
    const p = paramsFor(layer), extra: Record<string, string> = {};
    if (p.CQL_FILTER) extra.cql_filter = p.CQL_FILTER;
    if (p.viewParams) extra.viewParams = p.viewParams;
    const request = { wms: config.wms, layers: [layer.id], box, buffer: 6, count: 10, extra }, found = await getFeatures(request);
    return { layer, found, request };
  });
  if (ticket !== asked) return;
  const hits = results.flatMap((r) => (r.status === "fulfilled" && r.value.found.length ? [r.value] : [])), failed = results.filter((r) => r.status === "rejected").length;
  const areas = hits.flatMap((x) => x.found.map((f) => siteFor(x.layer.id, f)).filter((s): s is Site => Boolean(s)));
  const others = hits.filter((x) => !boundaries.includes(x.layer.id));
  const list = () => {
    selected = null; map.highlight([]);
    const [lon, lat] = toLonLat(at);
    openDetails("At this location", h("p", { class: "lead" }, `${toDms(lat, "lat")}, ${toDms(lon, "lon")}`),
      failed ? h("p", { class: "problem" }, `${failed} ${failed === 1 ? "layer" : "layers"} could not be checked.`) : null,
      areas.length ? h("h3", {}, areas.length === 1 ? "1 protected area" : `${areas.length} overlapping protected areas`) : h("p", {}, "No protected area shown on the map covers this spot."),
      areas.length ? siteList(areas, false, list) : null,
      ...others.map((x) => {
        const body = h("div", { class: "service-text" }, h("p", { class: "hint" }, "Loading…"));
        fetch(infoUrl({ ...x.request, format: "text/html", count: 3 })).then((r) => r.text()).then((t) => body.replaceChildren(safeHtml(t)), () => body.replaceChildren(h("p", { class: "problem" }, "Details could not be loaded.")));
        return h("section", {}, h("h3", {}, x.layer.title), body);
      }));
    if (others.length) map.highlight(others.flatMap((x) => x.found.slice(0, 3)));
  };
  say(areas.length ? `${areas.length} protected ${areas.length === 1 ? "area" : "areas"} here.` : others.length ? "Mapped features found here." : "Nothing mapped here on the layers that are on.");
  if (areas.length === 1 && !others.length) void selectSite(areas[0], false);
  else if (areas.length || others.length) list();
  else closeDetails();
}
const siteList = (list: Site[], zoom: boolean, back?: () => void) => h("ul", { class: "sites" }, ...list.map((s) => h("li", {}, h("button", { type: "button", onclick: () => void selectSite(s, zoom, back) }, h("strong", {}, s.name), h("span", {}, s.type)))));

// ---- Search ----
const features = new Map<string, Site[]>();
for (const s of sites) for (const f of [...s.habitat, ...s.species, ...s.geology]) features.set(f, [...(features.get(f) ?? []), s]);
interface Result { title: string; note: string; go: () => void }
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

function search(text: string): Result[] {
  const p = parsePoint(text);
  if (p) return [{ title: `Go to ${toDms(p.lat, "lat")}, ${toDms(p.lon, "lon")}`, note: "Location", go: () => { setPoints([{ ...p, label: "Point 1" }], true); void identify(toMercator([p.lon, p.lat])); } }];
  const words = fold(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = (name: string) => { const n = fold(name); return words.every((w) => n.includes(w)) ? (n.startsWith(words[0]) ? 0 : 1) : 9; };
  const areas = sites.map((s) => ({ s, r: rank(s.name) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r).slice(0, 7);
  const found = [...features].map(([f, list]) => ({ f, list, r: rank(f) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r || b.list.length - a.list.length).slice(0, 5);
  return [...areas.map(({ s }) => ({ title: s.name, note: s.type, go: () => void selectSite(s, true) })),
    ...found.map(({ f, list }) => ({ title: f, note: `Protected in ${list.length} ${list.length === 1 ? "area" : "areas"}`, go: () => { const open = () => { selected = null; map.highlight([]); openDetails(f, h("p", { class: "lead" }, `Protected in ${list.length} ${list.length === 1 ? "area" : "areas"}`), siteList(list, true, open)); }; open(); } }))];
}
function wireSearch() {
  const input = $<HTMLInputElement>("search"), box = $("results");
  let list: Result[] = [], active = -1;
  const close = () => { box.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); active = -1; };
  const pick = (r: Result) => { input.value = r.title.replace(/^Go to /, ""); close(); r.go(); if (matchMedia("(max-width: 800px)").matches) input.blur(); };
  const mark = (i: number) => { active = i; [...box.children].forEach((c, n) => c.setAttribute("aria-selected", String(n === i))); if (i >= 0) { input.setAttribute("aria-activedescendant", `r-${i}`); box.children[i].scrollIntoView({ block: "nearest" }); } };
  const refresh = () => {
    list = search(input.value); active = -1; input.removeAttribute("aria-activedescendant");
    box.replaceChildren(...(list.length ? list.map((r, i) => h("li", { role: "option", id: `r-${i}`, "aria-selected": "false", onmousedown: (e: Event) => { e.preventDefault(); pick(r); } }, h("strong", {}, r.title), h("span", {}, r.note)))
      : input.value.trim().length > 1 ? [h("li", { role: "option", "aria-disabled": "true", "aria-selected": "false" }, "No match. Check the spelling, or enter coordinates such as 56 12 30 N, 2 10 15 W.")] : []));
    box.hidden = !box.children.length; input.setAttribute("aria-expanded", String(!box.hidden));
  };
  input.addEventListener("input", refresh); input.addEventListener("focus", () => { input.select(); }); input.addEventListener("blur", close);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return close();
    if (e.key === "Enter" && list.length) { e.preventDefault(); return pick(list[Math.max(active, 0)]); }
    if (!list.length || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
    e.preventDefault(); if (box.hidden) refresh(); mark((active + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length);
  });
}

// ---- Locations ----
function setPoints(next: Point[], zoom: boolean) { points = next; map.setPins(points, zoom); drawPoints(); }
let locationText = "";
function drawPoints() {
  const area = h("textarea", { id: "locations", rows: 5, spellcheck: false, placeholder: "Platform A: 56 12 30 N, 2 10 15 W\n54.86, 2.22", "aria-describedby": "locations-help locations-problem", value: locationText, oninput: () => { locationText = area.value; } });
  const problem = h("p", { class: "problem", id: "locations-problem", role: "alert" });
  const out = h("ol", { class: "located" });
  const add = () => {
    const r = parseList(area.value);
    setPoints(r.points, true);
    const parts = [...r.problems.map((p) => `Line ${p.line} could not be read: "${p.text}".`), r.dropped ? `Only the first ${MAX_POINTS} locations were added.` : ""].filter(Boolean);
    if (!r.points.length && !parts.length) parts.push("Enter at least one location.");
    $("locations-problem").textContent = parts.join(" ");
    say(`${r.points.length} ${r.points.length === 1 ? "location" : "locations"} on the map.`);
  };
  $("panel-points").replaceChildren(
    h("div", { class: "field" }, h("label", { htmlFor: "locations" }, "Locations to compare"), h("p", { class: "hint", id: "locations-help" }, `One per line, up to ${MAX_POINTS}. Use degrees, minutes and seconds, or decimal degrees, with latitude first. A name and a colon can go in front.`), area),
    problem, h("div", { class: "actions" }, h("button", { type: "button", class: "primary", onclick: add }, "Show on map"), points.length ? h("button", { type: "button", onclick: () => { locationText = ""; setPoints([], false); say("Locations removed."); } }, "Remove all") : null), out);
  if (!points.length) return;
  const rows = points.map((p, i) => {
    const inside = h("p", { class: "hint" }, "Checking protected areas…");
    out.append(h("li", {}, h("button", { type: "button", class: "text", onclick: () => map.go(p.lon, p.lat, Math.max(map.zoom(), 9)) }, p.label), h("p", {}, `${toDms(p.lat, "lat")}, ${toDms(p.lon, "lon")}`), i > 0 ? h("p", { class: "hint" }, `${lengthText(distanceKm(points[i - 1], p) * 1000)} from ${points[i - 1].label}`) : null, inside));
    return { p, inside };
  });
  void inBatches(rows, 4, async ({ p, inside }) => {
    try {
      const found = await getFeatures({ wms: config.wms, layers: boundaries, box: boxAround(toMercator([p.lon, p.lat]), 10), buffer: 1, count: 20 });
      const names = [...new Set(found.map((f) => `${f.properties.equiv_site ?? f.properties.site_name}`))];
      inside.textContent = names.length ? `Inside ${names.join(", ")}` : "Not inside a protected area";
      inside.className = names.length ? "inside" : "hint";
    } catch { inside.textContent = "Could not be checked. Try again."; inside.className = "problem"; }
  });
}

// ---- Tools ----
function setMeasure(on: boolean) {
  $("measure").setAttribute("aria-pressed", String(on));
  map.measure(on, (text) => say(`Distance: ${text}. Click to start again.`));
  say(on ? "Click along a route. Double-click to finish." : "");
}
const currentView = () => encodeView({ centre: map.centre(), zoom: map.zoom(), layers: shown.map((s) => ({ id: s.layer.id, opacity: s.opacity })), filters: Object.fromEntries(shown.filter((s) => chosenCount(s.layer.id)).map((s) => [s.layer.id, choices[s.layer.id]])), site: selected && siteKey(selected), points });

async function print() {
  say("Preparing the page…");
  const [canvas] = await Promise.all([map.picture()]);
  const scale = document.querySelector<HTMLElement>(".ol-scale-line-inner"), width = $("map").clientWidth;
  const filters = shown.flatMap((s) => s.layer.filters.flatMap((f) => { const c = choices[s.layer.id]?.[f.attribute] ?? []; return c.length ? [`${s.layer.title}: ${c.map((v) => optionLabel(f.options.find((o) => optionValue(o) === v) ?? v)).join(", ")}`] : []; }));
  const image = h("img", { src: canvas.toDataURL("image/png"), alt: "The map as shown on screen" });
  const keys = shown.map((s) => h("figure", {}, h("figcaption", {}, s.layer.title), h("img", { src: legendUrl(config.wms, s.layer), alt: "" })));
  $("sheet").replaceChildren(h("h1", {}, selected ? selected.name : "UK Marine Protected Areas"),
    h("div", { class: "sheet-map" }, image, h("div", { class: "scale", style: `width:${((scale?.offsetWidth ?? 100) / width) * 100}%` }, scale?.textContent ?? "")),
    filters.length ? h("p", {}, `Filters: ${filters.join("; ")}`) : "", h("h2", {}, "Key"), h("div", { class: "sheet-key" }, ...keys),
    h("p", { class: "small" }, `${config.guidance} Made ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. Map layers: JNCC. Sea depth: EMODnet Bathymetry. Prototype, not an official JNCC map.`),
    h("p", { class: "small" }, `${location.origin}${location.pathname}`));
  await Promise.allSettled([...$("sheet").querySelectorAll("img")].map((i) => i.decode()));
  say(""); window.print();
}

const tabs = ["layers", "key", "points"];
function openTab(name: string, focus = false) {
  for (const t of tabs) { const on = t === name, b = $(`tab-${t}`); b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; $(`panel-${t}`).hidden = !on; if (on && focus) b.focus(); }
}
for (const [i, t] of tabs.entries()) {
  $(`tab-${t}`).addEventListener("click", () => openTab(t));
  $(`tab-${t}`).addEventListener("keydown", (e) => { const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (d) { e.preventDefault(); openTab(tabs[(i + d + 3) % 3], true); } });
}
$("zoom-in").onclick = () => map.zoomBy(1); $("zoom-out").onclick = () => map.zoomBy(-1); $("home").onclick = () => map.home(); $("back").onclick = () => map.back();
$("measure").onclick = () => setMeasure(!map.measuring());
$("background").onchange = (e) => map.background((e.target as HTMLSelectElement).value as "depth");
$("print").onclick = () => void print();
$("share").onclick = async () => {
  history.replaceState(null, "", currentView());
  try { await navigator.clipboard.writeText(location.href); say("Link copied. It opens this exact view."); } catch { say("The link is in the address bar, ready to copy."); }
};
$("about").onclick = () => {
  const p = $("about-panel"), open = p.hidden; p.hidden = !open; $("details").hidden = true; $("about").setAttribute("aria-expanded", String(open));
  if (open) p.replaceChildren(h("div", { class: "row head" }, h("h2", {}, "About this map"), iconButton("close", "Close", () => $("about").click())),
    h("p", {}, config.guidance), h("p", {}, "The layers, keys and site details come straight from JNCC's public map service each time you use the map."),
    h("p", {}, "Otis Powell built this prototype to show one way the service could work. It is not an official JNCC website. For decisions, use the ", h("a", { href: "https://jncc.gov.uk/mpa-mapper", target: "_blank", rel: "noopener noreferrer" }, "official MPA Mapper"), "."),
    h("h3", {}, "Using the map"), h("ul", {}, h("li", {}, "Click the map to see every protected area at that spot, including where they overlap."), h("li", {}, "Search for a habitat or species to list the areas that protect it."), h("li", {}, "With the keyboard, move to the map, use the arrow keys, then press Enter to check the centre.")));
  if (open) p.focus();
};
map.map.on("singleclick", (e) => { if (!map.measuring()) void identify(e.coordinate); });
$("map").addEventListener("keydown", (e) => { if (e.key === "Enter" && !map.measuring()) void identify(map.view.getCenter()!); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && map.measuring()) setMeasure(false); });
map.onMove(() => { $<HTMLButtonElement>("back").disabled = !map.canGoBack(); });
map.onLoading((busy, failed) => { $("map").classList.toggle("loading", busy); if (failed && !busy) say("Some map layers did not load. Move the map to try again."); });

// ---- Start ----
const opened = decodeView(location.hash);
if (opened.layers) shown = opened.layers.flatMap(({ id, opacity }) => (byId.has(id) ? [{ layer: byId.get(id)!, opacity }] : []));
if (opened.filters) for (const [id, c] of Object.entries(opened.filters)) {
  // Only accept values the filter really offers, so a link cannot send anything else to the service.
  for (const f of byId.get(id)?.filters ?? []) { const ok = (Array.isArray(c?.[f.attribute]) ? c[f.attribute] : []).filter((v) => f.options.some((o) => optionValue(o) === v)); if (ok.length) choices[id] = { ...choices[id], [f.attribute]: ok }; }
}
if (opened.points) points = opened.points;
drawLayers(); drawKey(); drawPoints(); draw(); wireSearch();
if (opened.centre) map.go(...opened.centre, opened.zoom); else map.home();
map.setPins(points, false);
const start = opened.site && sites.find((s) => siteKey(s) === opened.site);
if (start) void selectSite(start, !opened.centre);
if (configState !== "live") {
  const b = $("banner"); b.hidden = false;
  b.append(configState === "draft" ? "Draft preview. The public cannot see this version. " : "Showing changes you published in the staff demo. They are saved in this browser only. ",
    configState === "draft" ? h("a", { href: "./staff.html" }, "Back to staff tools") : h("button", { type: "button", class: "text", onclick: () => { store.reset(); location.reload(); } }, "Return to the original"));
}

