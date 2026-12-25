import "@fontsource/atkinson-hyperlegible-next/400.css";
import "@fontsource/atkinson-hyperlegible-next/600.css";
import "@fontsource/atkinson-hyperlegible-next/700.css";
import "./style.css";
import { allLayers, loadOriginal, store, type LayerConfig, type MapConfig } from "./config";
import { check, differences, type Problem } from "./publish";
import { $, h, iconButton } from "./dom";
import { serviceLayers } from "./wms";

const original = await loadOriginal();
const published = () => store.history().at(-1)?.config ?? original;
let draft: MapConfig = store.draft() ?? structuredClone(published());
let available: { id: string; title: string }[] = [];
/** The exact settings that last passed every check. Any edit clears it. */
let passed: string | null = null;
let problems: Problem[] | null = null, message = "";

const edited = () => JSON.stringify(draft) !== JSON.stringify(published());
function change(redraw = false) { store.saveDraft(draft); passed = null; problems = null; message = ""; if (redraw) draw(); else drawPublish(); }
const field = (label: string, id: string, input: HTMLElement, hint?: string) => h("div", { class: "field" }, h("label", { htmlFor: id }, label), hint && h("p", { class: "hint" }, hint), input);

function layerEditor(g: number, i: number) {
  const layers = draft.groups[g].layers, l = layers[i], id = `e-${l.id}`;
  const set = (patch: Partial<LayerConfig>) => { Object.assign(l, patch); change(); };
  const move = (by: number) => { layers.splice(i + by, 0, layers.splice(i, 1)[0]); change(true); $(`${id}-${by < 0 ? "up" : "down"}`)?.focus(); };
  const name = h("strong", {}, l.title);
  return h("li", { class: "edit" },
    h("div", { class: "row" }, h("div", { class: "edit-name" }, name, h("span", { class: "hint" }, l.id)),
      iconButton("up", `Move ${l.title} up`, () => move(-1), { disabled: i === 0, id: `${id}-up` }), iconButton("down", `Move ${l.title} down`, () => move(1), { disabled: i === layers.length - 1, id: `${id}-down` }), iconButton("close", `Remove ${l.title}`, () => { layers.splice(i, 1); change(true); })),
    h("details", {}, h("summary", { "aria-label": `Edit ${l.title}` }, "Edit"),
      field("Name shown on the map", id, h("input", { type: "text", id, value: l.title, oninput: (e: Event) => { const v = (e.target as HTMLInputElement).value; name.textContent = v; set({ title: v }); } })),
      field("Description", `${id}-d`, h("textarea", { id: `${id}-d`, rows: 3, value: l.description, oninput: (e: Event) => set({ description: (e.target as HTMLTextAreaElement).value }) })),
      field("Link to source and conditions of use", `${id}-m`, h("input", { type: "url", id: `${id}-m`, value: l.metadata ?? "", oninput: (e: Event) => set({ metadata: (e.target as HTMLInputElement).value.trim() || null }) })),
      field("Group", `${id}-g`, h("select", { id: `${id}-g`, onchange: (e: Event) => { const to = Number((e.target as HTMLSelectElement).value); layers.splice(i, 1); draft.groups[to].layers.push(l); change(true); } }, ...draft.groups.map((x, n) => h("option", { value: String(n), selected: n === g }, x.title)))),
      h("div", { class: "row check" }, h("input", { type: "checkbox", id: `${id}-v`, checked: l.visible, onchange: (e: Event) => set({ visible: (e.target as HTMLInputElement).checked }) }), h("label", { htmlFor: `${id}-v` }, "On when the map opens")),
      l.filters.length ? h("fieldset", {}, h("legend", {}, "Filters"), ...l.filters.map((f, n) => h("div", { class: "row" }, h("input", { type: "text", "aria-label": `Filter name for ${f.attribute}`, value: f.label, oninput: (e: Event) => { f.label = (e.target as HTMLInputElement).value; change(); } }), h("span", { class: "hint" }, `${f.options.length} choices`), iconButton("close", `Remove the ${f.label} filter`, () => { l.filters.splice(n, 1); change(true); })))) : null));
}

function addLayer() {
  const used = new Set(allLayers(draft).map((l) => l.id)), spare = available.filter((l) => !used.has(l.id));
  const list = h("select", { id: "add-layer" }, ...spare.map((l) => h("option", { value: l.id }, `${l.title || l.id} (${l.id})`))), group = h("select", { id: "add-group" }, ...draft.groups.map((g, i) => h("option", { value: String(i) }, g.title)));
  return h("section", {}, h("h2", {}, "Add a layer"),
    spare.length ? h("div", { class: "add" }, field("Layer on the map service", "add-layer", list), field("Group", "add-group", group), h("button", { type: "button", onclick: () => {
      const l = spare.find((x) => x.id === list.value)!;
      draft.groups[Number(group.value)].layers.push({ id: l.id, title: l.title || l.id, description: "", metadata: null, download: null, visible: false, opacity: 1, extent: null, siteSources: [], keyLayer: l.id, keyMatched: false, filters: [] });
      change(true); $(`e-${l.id}-up`)?.scrollIntoView({ block: "center" });
    } }, "Add layer")) : h("p", { class: "hint" }, available.length ? "Every layer on the service is already on the map." : "Asking the map service which layers it has…"));
}

function drawPublish() {
  const changes = differences(published(), draft), ready = passed === JSON.stringify(draft), box = $("publish");
  const note = h("input", { type: "text", id: "note", placeholder: "For example, added new reef survey" });
  box.replaceChildren(h("h2", {}, "Publish"),
    h("h3", {}, changes.length ? `${changes.length} ${changes.length === 1 ? "change" : "changes"} in this draft` : "No changes yet"),
    changes.length ? h("ul", { class: "changes" }, ...changes.slice(0, 12).map((c) => h("li", {}, c)), changes.length > 12 ? h("li", {}, `and ${changes.length - 12} more`) : null) : h("p", { class: "hint" }, "Edit anything on the left to start a draft."),
    h("ol", { class: "steps" },
      h("li", {}, h("a", { class: "button", href: "./index.html?draft", target: "_blank" }, "Preview the draft"), h("p", { class: "hint" }, "Opens the whole public map with your changes.")),
      h("li", {}, h("button", { type: "button", disabled: !changes.length, onclick: async (e: Event) => {
        const b = e.target as HTMLButtonElement; b.disabled = true; b.textContent = "Checking…";
        const testing = JSON.stringify(draft);
        const found = await check(draft);
        if (testing !== JSON.stringify(draft)) return drawPublish();
        problems = found; passed = problems.length ? null : testing; drawPublish();
      } }, "Check against the live service"), h("p", { class: "hint" }, "Confirms every layer is live and has the details its filters need."),
        problems && h("div", { role: "status" }, problems.length ? h("ul", { class: "problem" }, ...problems.map((p) => h("li", {}, p.text))) : h("p", { class: "inside" }, "All checks passed."))),
      h("li", {}, field("What changed", "note", note), h("button", { type: "button", class: "primary", disabled: !ready, onclick: () => {
        const v = store.publish(draft, note.value.trim() || "No note"); draft = structuredClone(published()); passed = null; problems = null; message = `Version ${v} is published in this browser.`; draw();
      } }, "Approve and publish"), h("p", { class: "hint" }, "In the real service, a different person must approve."))),
    h("p", { role: "status", class: "inside" }, message),
    h("h3", {}, "Published versions"),
    h("ul", { class: "history" }, ...[...store.history()].reverse().map((p) => h("li", {}, h("strong", {}, `Version ${p.version}`), h("span", {}, `${new Date(p.when).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}. ${p.note}`), h("button", { type: "button", class: "text", onclick: () => { draft = structuredClone(p.config); change(true); } }, "Restore as a draft"))),
      h("li", {}, h("strong", {}, "Version 1"), h("span", {}, "The starting version, matching the current mapper's layers."), h("button", { type: "button", class: "text", onclick: () => { draft = structuredClone(original); change(true); } }, "Restore as a draft"))),
    edited() ? h("button", { type: "button", onclick: () => { draft = structuredClone(published()); change(true); } }, "Discard this draft") : "");
}

function draw() {
  const open = new Set([...document.querySelectorAll<HTMLDetailsElement>("details.group[open]")].map((d) => d.dataset.group));
  $("staff").replaceChildren(
    h("div", { class: "editor" },
      h("section", {}, h("h2", {}, "Settings"),
        field("Map service address", "wms", h("input", { type: "url", id: "wms", value: draft.wms, oninput: (e: Event) => { draft.wms = (e.target as HTMLInputElement).value.trim(); change(); }, onchange: () => void findLayers() }), "If the service moves, change it here. Layer names stay the same."),
        field("Guidance shown to the public", "guidance", h("textarea", { id: "guidance", rows: 4, value: draft.guidance, oninput: (e: Event) => { draft.guidance = (e.target as HTMLTextAreaElement).value; change(); } }))),
      h("section", {}, h("h2", {}, "Layers"), ...draft.groups.map((g, gi) => h("details", { class: "group", "data-group": g.title, open: open.has(g.title) || (!open.size && gi === 0) }, h("summary", {}, h("span", {}, g.title), h("span", { class: "count" }, String(g.layers.length))), h("ul", {}, ...g.layers.map((_, i) => layerEditor(gi, i)))))),
      addLayer()),
    h("aside", { id: "publish", class: "publish", "aria-label": "Publish" }));
  drawPublish();
}
async function findLayers() { try { available = await serviceLayers(draft.wms); } catch { available = []; } draw(); }
draw(); void findLayers();
