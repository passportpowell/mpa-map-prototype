import { describe, expect, it } from "vitest";
import type { MapConfig } from "../src/config";
import { distanceKm, MAX_POINTS, parseList, parsePoint, toDms } from "../src/coords";
import { checkText, differences } from "../src/publish";
import { decodeView, encodeView } from "../src/share";
import { equalsFilter, filterParams, siteFilter, toMercator } from "../src/wms";

describe("reading locations", () => {
  const near = (text: string, lat: number, lon: number) => { const p = parsePoint(text); expect(p, text).not.toBeNull(); expect(p!.lat).toBeCloseTo(lat, 4); expect(p!.lon).toBeCloseTo(lon, 4); };
  it.each([
    ["56 12 30 N, 2 10 15 W", 56.20833, -2.17083], ["56°12'30\"N 2°10'15\"W", 56.20833, -2.17083], ["56° 12′ 30″ N, 002° 10′ 15″ W", 56.20833, -2.17083],
    ["N56 12 30, W2 10 15", 56.20833, -2.17083], ["2 10 15 W, 56 12 30 N", 56.20833, -2.17083], ["56 12.5 N, 2 10.25 W", 56.20833, -2.17083],
    ["54.86, 2.22", 54.86, 2.22], ["54.86 -2.22", 54.86, -2.22], ["-54.86, -2.22", -54.86, -2.22], ["54.86N 2.22E", 54.86, 2.22], ["56:12:30N, 2:10:15W", 56.20833, -2.17083],
  ])("reads %s", (t, lat, lon) => near(t, lat, lon));
  it.each(["", "Dogger Bank", "56", "95, 2", "56 75 10 N, 2 W", "56 N, 58 N", "-56 N, 2 W", "54.86, 2.22, 3"])("rejects %s", (t) => expect(parsePoint(t)).toBeNull());
  it("keeps names, reports bad lines and applies the limit", () => {
    const r = parseList("Platform A: 56 12 30 N, 2 10 15 W\n\nnonsense\n54.86, 2.22");
    expect(r.points.map((p) => p.label)).toEqual(["Platform A", "Point 2"]);
    expect(r.problems).toEqual([{ line: 3, text: "nonsense" }]);
    expect(parseList(Array(MAX_POINTS + 3).fill("54, 2").join("\n"))).toMatchObject({ dropped: 3 });
  });
  it("writes degrees without ever showing 60 seconds", () => { expect(toDms(-2.17083, "lon")).toBe("2°10′15″W"); expect(toDms(55.99999, "lat")).toBe("56°00′00″N"); });
  it("measures a degree of latitude", () => expect(distanceKm({ lat: 55, lon: 0 }, { lat: 56, lon: 0 })).toBeCloseTo(111.19, 1));
});

describe("asking the map service", () => {
  const f = (match: "contains" | "equals" | "view-parameter") => ({ attribute: "a", label: "A", match, options: [] });
  it("combines choices", () => {
    expect(filterParams([f("contains")], { a: ["Mud", "Sand"] })).toEqual({ CQL_FILTER: "(a LIKE '%Mud%' OR a LIKE '%Sand%')" });
    expect(filterParams([f("equals")], { a: ["Bedrock"] })).toEqual({ CQL_FILTER: "a IN ('Bedrock')" });
    expect(filterParams([f("view-parameter")], { a: ["SPA_2", "SPA_4"] })).toEqual({ viewParams: "a:'SPA_2'\\,'SPA_4';" });
    expect(filterParams([f("contains")], {})).toEqual({});
  });
  it("escapes quotes so a value cannot change the question", () => {
    expect(equalsFilter("n", "St Abb's' OR 1=1")).toBe("n = 'St Abb''s'' OR 1=1'");
    expect(siteFilter("mpa", "Lyme Bay")).toBe("mpa ILIKE 'Lyme Bay%'");
  });
  it("projects like the map", () => { const [x, y] = toMercator([2.2189, 54.8575]); expect(x).toBeCloseTo(247006.8, 0); expect(y).toBeCloseTo(7333963, -3); });
});

describe("sharing a view", () => {
  it("round-trips", () => {
    const v = { centre: [2.2189, 54.8575] as [number, number], zoom: 8, layers: [{ id: "mcz", opacity: 0.5 }, { id: "eez", opacity: 1 }], filters: { mcz: { habitat: ["Subtidal sand, mixed & more"] } }, site: "sac_mc_full|UK0030352", points: [{ lat: 54.86, lon: 2.22, label: "Platform A, north" }] };
    expect(decodeView(encodeView(v))).toEqual(v);
  });
  it("survives a damaged link", () => { expect(decodeView("#at=x,y,z&filters={bad&points=3")).toEqual({}); expect(decodeView("")).toEqual({}); });
});

describe("publishing", () => {
  const layer = (id: string, title = id) => ({ id, title, description: "", metadata: null, download: null, visible: true, opacity: 1, extent: null, siteSources: [], keyLayer: id, keyMatched: false, filters: [] });
  const base = (): MapConfig => ({ version: 1, wms: "https://example.org/wms", guidance: "Text", groups: [{ title: "One", layers: [layer("a"), layer("b"), layer("c")] }, { title: "Two", layers: [] }] });
  it("lists what changed in plain words", () => {
    const after = base(); after.groups[0].layers[0].title = "Reefs"; after.groups[0].layers.reverse(); after.groups[1].layers.push(layer("d", "New"));
    expect(differences(base(), after)).toEqual(["Renamed a to Reefs", "Added New", "Order changed in One"]);
    expect(differences(base(), base())).toEqual([]);
  });
  it("does not call a removal or a move a reorder", () => {
    const after = base(); after.groups[1].layers.push(after.groups[0].layers.splice(1, 1)[0]); expect(differences(base(), after)).toEqual(["Moved b to Two"]);
  });
  it("finds text problems", () => {
    const c = base(); c.wms = "nope"; c.guidance = " "; c.groups[0].layers[0].title = ""; c.groups[0].layers[1].metadata = "javascript:alert(1)"; c.groups[1].layers.push(layer("c"));
    expect(checkText(c)).toHaveLength(5);
  });
});
