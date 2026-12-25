import type { Filter, FilterOption, LayerConfig } from "./config";

/** Chosen filter values for one layer, keyed by attribute. */
export type Choices = Record<string, string[]>;
export type LonLatBox = [number, number, number, number];
export interface Feature { type: "Feature"; id?: string; geometry: { type: string; coordinates: unknown }; properties: Record<string, string | number | null> }

export const optionValue = (o: FilterOption) => (typeof o === "string" ? o : o.value);
export const optionLabel = (o: FilterOption) => (typeof o === "string" ? o : o.label);
const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;
/** Inside LIKE, % and _ are wildcards. A dot is not. */
const like = (s: string) => quote(s).replace(/[%_]/g, "\\$&");
const wrap = (s: string) => like(s).replace(/^'/, "'%").replace(/'$/, "%'");

/** Within one filter, any chosen value may match. Between filters, all must match. */
export function filterParams(filters: Filter[], choices: Choices): { CQL_FILTER?: string; viewParams?: string } {
  const cql: string[] = [], view: string[] = [];
  for (const f of filters) {
    const chosen = choices[f.attribute] ?? [];
    if (!chosen.length) continue;
    if (f.match === "view-parameter") view.push(`${f.attribute}:${chosen.map(quote).join("\\,")};`);
    else if (f.match === "equals") cql.push(`${f.attribute} IN (${chosen.map(quote).join(",")})`);
    else cql.push(`(${chosen.map((v) => `${f.attribute} LIKE ${wrap(v)}`).join(" OR ")})`);
  }
  return { ...(cql.length && { CQL_FILTER: cql.join(" AND ") }), ...(view.length && { viewParams: view.join("") }) };
}

/** Matches "Darwin Mounds" and "Darwin Mounds SAC", but not "Greater Darwin Mounds". */
export const siteFilter = (field: string, name: string) => `${field} ILIKE ${like(name).replace(/'$/, "%'")}`;
export const equalsFilter = (field: string, value: string) => `${field} = ${quote(value)}`;

/** The key image for a layer. For layers that share one key, only the entries that layer uses. */
export function legendUrl(wms: string, l: { keyLayer: string; keyMatched: boolean }) {
  return `${wms}?${new URLSearchParams({
    service: "WMS", version: "1.0.0", request: "GetLegendGraphic", layer: l.keyLayer, format: "image/png", transparent: "true",
    legend_options: `fontAntiAliasing:true;fontName:Arial;fontSize:12;dpi:110${l.keyMatched ? ";hideEmptyRules:true" : ""}`,
    ...(l.keyMatched && { srs: "EPSG:3857", bbox: "-2800000,6000000,700000,9800000", width: "20", height: "20", srcwidth: "900", srcheight: "900" }),
  })}`;
}

const MERCATOR = 20037508.34;
export const toMercator = ([lon, lat]: [number, number]): [number, number] =>
  [(lon * MERCATOR) / 180, (Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) / Math.PI) * MERCATOR];

const SIZE = 101;
export interface InfoRequest { wms: string; layers: string[]; box: [number, number, number, number]; buffer: number; count: number; format?: string; extra?: Record<string, string> }
export function infoUrl({ wms, layers, box, buffer, count, format = "application/json", extra = {} }: InfoRequest) {
  return `${wms}?${new URLSearchParams({
    service: "WMS", version: "1.3.0", request: "GetFeatureInfo", layers: layers.join(","), query_layers: layers.join(","), styles: "", crs: "EPSG:3857",
    bbox: box.join(","), width: String(SIZE), height: String(SIZE), i: "50", j: "50", buffer: String(buffer), info_format: format, feature_count: String(count), ...extra,
  })}`;
}
/** A box centred on a map position, so the middle pixel is the place clicked. */
export function boxAround([x, y]: number[], metresPerPixel: number): [number, number, number, number] {
  const half = (SIZE / 2) * metresPerPixel;
  return [x - half, y - half, x + half, y + half];
}
/** A box covering a site with a small margin. */
export function boxOver(e: LonLatBox): [number, number, number, number] {
  const [x1, y1] = toMercator([e[0], e[1]]), [x2, y2] = toMercator([e[2], e[3]]);
  const pad = Math.max(x2 - x1, y2 - y1) * 0.05 + 500;
  return [x1 - pad, y1 - pad, x2 + pad, y2 + pad];
}

export async function getFeatures(request: InfoRequest, signal?: AbortSignal): Promise<Feature[]> {
  const r = await fetch(infoUrl(request), { signal: signal ?? AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`The map service replied ${r.status}`);
  const body = await r.text();
  // GeoServer reports problems as XML with a normal 200 reply.
  if (body.startsWith("<")) throw new Error("The map service could not answer that request");
  return (JSON.parse(body) as { features: Feature[] }).features;
}

export async function inBatches<T, R>(items: T[], size: number, run: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.allSettled(items.slice(i, i + size).map(run)));
  return out;
}

/** Layers that hold records for a site. Uses the site name JNCC already stores on each feature. */
export async function layersForSite(wms: string, layers: LayerConfig[], site: { field: string; extent: LonLatBox }): Promise<{ found: LayerConfig[]; failed: number }> {
  const candidates = layers.filter((l) => l.siteSources.length);
  const results = await inBatches(candidates, 6, async (l) => {
    for (const { layer, field } of l.siteSources) if ((await getFeatures({ wms, layers: [layer], box: boxOver(site.extent), buffer: 50, count: 1, extra: { cql_filter: siteFilter(field, site.field) } })).length) return true;
    return false;
  });
  return { found: candidates.filter((_, i) => { const r = results[i]; return r.status === "fulfilled" && r.value; }), failed: results.filter((r) => r.status === "rejected").length };
}

export async function serviceLayers(wms: string): Promise<{ id: string; title: string }[]> {
  const r = await fetch(`${wms}?service=WMS&version=1.3.0&request=GetCapabilities`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`The map service replied ${r.status}`);
  const xml = new DOMParser().parseFromString(await r.text(), "text/xml");
  const child = (l: Element, tag: string) => [...l.children].find((c) => c.localName === tag)?.textContent?.trim() ?? "";
  const found = [...xml.getElementsByTagName("Layer")].map((l) => ({ id: child(l, "Name"), title: child(l, "Title") })).filter((l) => l.id);
  if (!found.length) throw new Error("That address did not return a list of map layers");
  return found;
}
