// Builds public/config.json (what the map shows) and public/sites.json (the search index)
// from two public sources: the current mapper's settings and JNCC's public WMS.
// Run with `npm run data`. The website itself never needs this script to run.
import { mkdir, writeFile } from "node:fs/promises";

const WMS = "https://mpa-ows.jncc.gov.uk/geoserver/mpa_mapper/wms";
const SETTINGS = "https://api.mpa.jncc.gov.uk/api/mapinstance/MPA";
const BIRDS = "https://api.mpa.jncc.gov.uk/api/lookup/spaSP";

// The attribute that names the protected area on each feature layer.
const SITE_FIELD = {
  prot_mollusc_points: "site_name", prot_fish_points: "site_name", prot_oabm_fish_poly: "site_name",
  hp_seasonalcomp: "sitename", prot_lsf: "site_name", annexi_polygons_reefs: "site_name",
  annexi_polygons_sandbanks: "site_name", annexi_points_ssmblg: "site_name", mcz_bsh_line: "mpa",
  mcz_bsh_point: "mpa", bsh_polygons: "mpa", mcz_foci_poly: "mpa", mcz_foci_points: "mpa",
  prot_dssa: "nc_mpa", pmf_seamount_com_points: "nc_mpa", prot_coral_garden_points: "nc_mpa",
  annexi_points_reefs: "site_name", survey_foci_line: "mpa", annexi_polygons_ssmblg: "site_name",
  annexi_lines_reefs: "site_name", pmf_mud_habitats: "nc_mpa", survey_pmf_line_muds: "nc_mpa",
  survey_pmf_line_sandgrav: "nc_mpa", pmf_poly: "site_name", prot_sandgrav_points: "nc_mpa",
  marinepf_mcz_poly: "mpa", geolpf_mcz_poly: "mpa", glacialpf_mcz_poly: "mpa",
  keygeodivareas_xncmpa: "site_name", gems_geodiversity_line: "site_name", gems_geodiversity_poly: "site_name",
  byelaws: "mpa",
};

// Two layers published as one, each naming the protected area differently, so each half is asked separately.
const COMBINED = { scot_fish_measures_restrictions: [{ layer: "scot_fish_meas", field: "mpa" }, { layer: "scot_fish_restrictions", field: "mpa_site" }] };

// Site boundary layers, with the attributes staff can offer as filters.
const SITE_LAYERS = {
  sac_mc_full: { type: "Special Area of Conservation", filters: ["habitat", "species"] },
  spa_mc_full: { type: "Special Protection Area", filters: [] },
  mcz: { type: "Marine Conservation Zone", filters: ["habitat", "species", "geology"] },
  ncmpa_full: { type: "Scottish Marine Protected Area", filters: ["habitat", "species", "geology"] },
  hpmas: { type: "Highly Protected Marine Area", filters: [] },
  mnr: { type: "Isle of Man Marine Nature Reserve", filters: [] },
  jersey_mpa: { type: "Jersey Marine Protected Area", filters: [] },
};
const FILTER_LABEL = { habitat: "Protected habitat", species: "Protected species", geology: "Protected geology", subtype: "Type" };
// These layers share one key covering all of them, so ask only for the entries each layer uses.
const SHARED_KEY = new Set(["sac_mc_full", "spa_mc_full", "mcz", "ncmpa_full", "hpmas"]);
const PLACEHOLDER = /^(refer to data form|the marine ecosystem of the area|none|0|)$/i;

const text = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(50_000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.text();
};

/** Every feature of a layer whose shape touches the box, using a click with a wide buffer. */
async function features(layer, bbox) {
  const q = new URLSearchParams({
    service: "WMS", version: "1.3.0", request: "GetFeatureInfo", layers: layer, query_layers: layer, styles: "",
    crs: "EPSG:3857", bbox: bbox.join(","), width: 101, height: 101, i: 50, j: 50, buffer: 50,
    info_format: "application/json", feature_count: 5000,
  });
  return JSON.parse(await text(`${WMS}?${q}`)).features;
}

// Overlapping boxes: small sites can be skipped when the box is very wide.
const BOXES = [];
for (let x = -2_000_000; x < 500_000; x += 500_000) for (let y = 6_100_000; y < 9_600_000; y += 700_000) BOXES.push([x, y, x + 500_000, y + 700_000]);

const round = (n) => Math.round(n * 1e4) / 1e4;
const list = (v) => (v ?? "").split(";").map((s) => s.trim()).filter((s) => !PLACEHOLDER.test(s));
const extentOf = (geometry) => {
  let e = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c) => typeof c[0] === "number" ? (e = [Math.min(e[0], c[0]), Math.min(e[1], c[1]), Math.max(e[2], c[0]), Math.max(e[3], c[1])]) : c.forEach(walk);
  walk(geometry.coordinates);
  return e;
};
const R = 20037508.34;
const lonLat = ([x, y]) => [round((x / R) * 180), round((360 / Math.PI) * Math.atan(Math.exp((y / R) * Math.PI)) - 90)];

async function siteIndex(layer) {
  const found = new Map();
  for (let i = 0; i < BOXES.length; i += 5) {
    for (const batch of await Promise.all(BOXES.slice(i, i + 5).map((b) => features(layer, b)))) for (const f of batch) found.set(f.properties.site_code || f.properties.equiv_site || f.properties.site_name, f);
  }
  return [...found.values()].map(({ properties: p, geometry }) => {
    const e = extentOf(geometry);
    return {
      name: p.equiv_site ?? p.site_name, field: p.site_name, code: p.site_code ?? null, layer, type: SITE_LAYERS[layer].type,
      waters: p.country ?? null, extent: [...lonLat([e[0], e[1]]), ...lonLat([e[2], e[3]])],
      habitat: list(p.habitat), species: list(p.species), geology: list(p.geology),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

const [settings, birds, capabilities] = await Promise.all([text(SETTINGS).then(JSON.parse), text(BIRDS).then(JSON.parse), text(`${WMS}?service=WMS&version=1.3.0&request=GetCapabilities`)]);
const extents = {};
for (const block of capabilities.split(/<Layer[\s>]/).slice(2)) {
  const name = block.match(/<Name>([^<]+)<\/Name>/)?.[1];
  const box = ["westBoundLongitude", "southBoundLatitude", "eastBoundLongitude", "northBoundLatitude"].map((k) => Number(block.match(new RegExp(`<${k}>([^<]+)<`))?.[1]));
  if (name && box.every(Number.isFinite)) extents[name] = box.map(round);
}

const sites = [];
for (const layer of Object.keys(SITE_LAYERS)) sites.push(...await siteIndex(layer));
const options = (layer, attribute) => [...new Set(sites.filter((s) => s.layer === layer).flatMap((s) => s[attribute]))].sort((a, b) => a.localeCompare(b));

async function subtypes(layer) {
  const values = new Set();
  for (const b of BOXES) for (const f of await features(layer, b).catch(() => [])) if (!PLACEHOLDER.test(f.properties.subtype ?? "")) values.add(f.properties.subtype);
  return [...values].sort();
}

const clean = (s) => (s ?? "").replace(/<[^>]+>/g, " ").replace(/\uFFFD/g, "-").replace(/\s+/g, " ").trim();
const groups = [];
for (const g of settings.layerGroups.sort((a, b) => a.order - b.order)) {
  const layers = [];
  for (const l of g.layers.sort((a, b) => b.order - a.order)) {
    if (!l.url.includes("mpa-ows.jncc.gov.uk")) continue;
    const filters = (SITE_LAYERS[l.layerName]?.filters ?? []).map((a) => ({ attribute: a, label: FILTER_LABEL[a], match: "contains", options: options(l.layerName, a) })).filter((f) => f.options.length);
    if (["annexi_polygons_reefs", "prot_coral_garden_points"].includes(l.layerName)) filters.push({ attribute: "subtype", label: FILTER_LABEL.subtype, match: "equals", options: await subtypes(l.layerName) });
    if (l.layerName === "spa_mc_full") filters.push({ attribute: "species", label: FILTER_LABEL.species, match: "view-parameter", options: birds.map((b) => ({ label: b.name, value: b.code })) });
    layers.push({
      id: l.layerName, title: clean(l.name), description: clean(l.metadataDescription), metadata: l.metadataUrl?.trim() || null, download: l.downloadURL?.trim() || null,
      visible: l.visible, opacity: l.opacity, extent: extents[l.layerName] ?? null, siteSources: COMBINED[l.layerName] ?? (SITE_FIELD[l.layerName] ? [{ layer: l.layerName, field: SITE_FIELD[l.layerName] }] : []), keyLayer: l.legendLayerName || l.layerName, keyMatched: SHARED_KEY.has(l.layerName), filters,
    });
  }
  groups.push({ title: clean(g.name), layers });
}

await mkdir("public", { recursive: true });
const missing = groups.flatMap((g) => g.layers).filter((l) => !l.extent).map((l) => l.id);
await writeFile("public/config.json", JSON.stringify({
  version: 1, wms: WMS,
  guidance: "Shows the boundaries of every UK Marine Protected Area. Maps of protected habitats, species and geology cover offshore sites only, so a blank area does not mean a feature is absent.",
  groups,
}, null, 1));
await writeFile("public/sites.json", JSON.stringify(sites));
console.log("layers", groups.flatMap((g) => g.layers).length, "without extent", missing, "sites", sites.length);
for (const layer of Object.keys(SITE_LAYERS)) console.log(layer, sites.filter((s) => s.layer === layer).length);
