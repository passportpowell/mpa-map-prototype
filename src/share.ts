import type { Choices } from "./wms";

/** Everything needed to reopen the same view. Kept after the # so it is never sent to a server. */
export interface View {
  centre: [number, number]; zoom: number; layers: { id: string; opacity: number }[];
  filters: Record<string, Choices>; site: string | null; points: { lat: number; lon: number; label: string }[];
}
export function encodeView(v: View) {
  const q = new URLSearchParams({ at: `${v.centre.map((n) => n.toFixed(4)).join(",")},${v.zoom.toFixed(2)}`, layers: v.layers.map((l) => (l.opacity === 1 ? l.id : `${l.id}:${l.opacity}`)).join(",") });
  if (Object.keys(v.filters).length) q.set("filters", JSON.stringify(v.filters));
  if (v.site) q.set("site", v.site);
  if (v.points.length) q.set("points", JSON.stringify(v.points.map((p) => [Number(p.lat.toFixed(5)), Number(p.lon.toFixed(5)), p.label])));
  return `#${q}`;
}
export function decodeView(hash: string): Partial<View> {
  const q = new URLSearchParams(hash.replace(/^#/, "")), out: Partial<View> = {};
  const at = q.get("at")?.split(",").map(Number);
  if (at?.length === 3 && at.every(Number.isFinite) && Math.abs(at[1]) <= 85) { out.centre = [at[0], at[1]]; out.zoom = at[2]; }
  if (q.has("layers")) out.layers = q.get("layers")!.split(",").filter(Boolean).map((l) => { const [id, o] = l.split(":"); const n = Number(o ?? 1); return { id, opacity: n >= 0 && n <= 1 ? n : 1 }; });
  try {
    const f = JSON.parse(q.get("filters") ?? "null") as unknown;
    if (f && typeof f === "object") out.filters = f as Record<string, Choices>;
    const p = JSON.parse(q.get("points") ?? "null") as unknown;
    if (Array.isArray(p)) out.points = p.filter((x) => Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1])).slice(0, 50).map(([lat, lon, label]) => ({ lat, lon, label: String(label ?? "") }));
  } catch { /* A damaged link still opens the map. */ }
  if (q.get("site")) out.site = q.get("site");
  return out;
}
