import { allLayers, type MapConfig } from "./config";
import { boxOver, getFeatures, inBatches, serviceLayers } from "./wms";

export interface Problem { layer: string | null; text: string }
const isLink = (s: string) => { try { return /^https?:$/.test(new URL(s).protocol); } catch { return false; } };

/** Problems that can be found without contacting the service. */
export function checkText(c: MapConfig): Problem[] {
  const out: Problem[] = [], seen = new Set<string>();
  if (!isLink(c.wms)) out.push({ layer: null, text: "The map service address is not a web address." });
  if (!c.guidance.trim()) out.push({ layer: null, text: "The public guidance is empty." });
  for (const l of allLayers(c)) {
    if (!l.title.trim()) out.push({ layer: l.id, text: `The layer ${l.id} has no name.` });
    if (l.metadata && !isLink(l.metadata)) out.push({ layer: l.id, text: `The source link for ${l.title || l.id} is not a web address.` });
    if (seen.has(l.id)) out.push({ layer: l.id, text: `${l.title} is on the map twice.` });
    seen.add(l.id);
  }
  return out;
}
/** Nothing is published until every layer it uses is already live on the map service. */
export async function check(c: MapConfig): Promise<Problem[]> {
  const out = checkText(c);
  if (out.some((p) => p.layer === null && p.text.includes("address"))) return out;
  let live: Set<string>;
  try { live = new Set((await serviceLayers(c.wms)).map((l) => l.id)); } catch (e) { return [...out, { layer: null, text: `The map service could not be checked. ${(e as Error).message}.` }]; }
  const layers = allLayers(c);
  for (const l of layers) if (!live.has(l.id)) out.push({ layer: l.id, text: `${l.title} is not live on the map service yet.` });
  const filtered = layers.filter((l) => live.has(l.id) && l.extent && l.filters.some((f) => f.match !== "view-parameter"));
  const results = await inBatches(filtered, 4, async (l) => {
    const [f] = await getFeatures({ wms: c.wms, layers: [l.id], box: boxOver(l.extent!), buffer: 50, count: 1 });
    return l.filters.filter((x) => x.match !== "view-parameter" && !(x.attribute in (f?.properties ?? {}))).map((x) => `${l.title} has no "${x.attribute}" details, so its ${x.label} filter would not work.`);
  });
  results.forEach((r, i) => r.status === "fulfilled" ? r.value.forEach((text) => out.push({ layer: filtered[i].id, text })) : out.push({ layer: filtered[i].id, text: `${filtered[i].title} could not be checked. Try again.` }));
  return out;
}

export function differences(before: MapConfig, after: MapConfig): string[] {
  const out: string[] = [];
  if (before.wms !== after.wms) out.push("Map service address changed");
  if (before.guidance !== after.guidance) out.push("Public guidance changed");
  const place = (c: MapConfig) => new Map(c.groups.flatMap((g) => g.layers.map((l) => [l.id, { l, group: g.title }] as const)));
  const a = place(before), b = place(after);
  for (const [id, { l }] of a) if (!b.has(id)) out.push(`Removed ${l.title}`);
  for (const [id, { l, group }] of b) {
    const old = a.get(id);
    if (!old) { out.push(`Added ${l.title}`); continue; }
    if (old.l.title !== l.title) out.push(`Renamed ${old.l.title} to ${l.title}`);
    if (old.group !== group) out.push(`Moved ${l.title} to ${group}`);
    if (old.l.visible !== l.visible) out.push(`${l.title} is now ${l.visible ? "on" : "off"} when the map opens`);
    if (old.l.description !== l.description) out.push(`Description changed for ${l.title}`);
    if (old.l.metadata !== l.metadata) out.push(`Source link changed for ${l.title}`);
    if (JSON.stringify(old.l.filters) !== JSON.stringify(l.filters)) out.push(`Filters changed for ${l.title}`);
  }
  for (const g of after.groups) {
    const kept = (c: MapConfig) => (c.groups.find((x) => x.title === g.title)?.layers ?? []).map((l) => l.id).filter((id) => a.get(id)?.group === g.title && b.get(id)?.group === g.title);
    if (kept(before).join() !== kept(after).join()) out.push(`Order changed in ${g.title}`);
  }
  return out;
}
