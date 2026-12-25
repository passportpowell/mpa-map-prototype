export interface Point { lat: number; lon: number; label: string }

const NUMBER = String.raw`\d+(?:\.\d+)?`;
const PART = new RegExp(String.raw`([NSEW])?\s*([-+])?(${NUMBER})(?:\s*[°ºd:\s]\s*(${NUMBER}))?(?:\s*['′’m:\s]\s*(${NUMBER}))?\s*(?:["″”s]|'')?\s*([NSEW])?`, "iy");

function part(text: string, from: number) {
  PART.lastIndex = from;
  const m = PART.exec(text);
  if (!m) return null;
  const [all, before, sign, d, min, sec, after] = m;
  const letter = (before ?? after)?.toUpperCase();
  if (before && after || sign && letter || Number(min ?? 0) >= 60 || Number(sec ?? 0) >= 60) return null;
  const value = Number(d) + Number(min ?? 0) / 60 + Number(sec ?? 0) / 3600;
  return { value: sign === "-" || letter === "S" || letter === "W" ? -value : value, letter, end: from + all.length, pieces: sec ? 3 : min ? 2 : 1 };
}

/** Reads one location: "56 12 30 N, 2 10 15 W", "56°12'30"N 2°10'15"W", "56.21, -2.17". Latitude first unless letters say otherwise. */
export function parsePoint(input: string): Omit<Point, "label"> | null {
  const text = input.trim();
  if (!text) return null;
  // A comma or semicolon, or a compass letter, marks where the first half ends.
  const split = text.match(/^(.*?)\s*[,;]\s*(.*)$/) ?? text.match(/^(.*?[NSEW])\s+([-+\d].*)$/i) ?? text.match(/^([NSEW].*?)\s*([NSEW].*)$/i) ?? text.match(/^([-+]?\d+(?:\.\d+)?)\s+([-+]?\d+(?:\.\d+)?)$/);
  if (!split) return null;
  const halves = [split[1], split[2]].map((h) => { const p = part(h, 0); return p && p.end === h.length ? p : null; });
  const [a, b] = halves;
  if (!a || !b) return null;
  const aIsLon = a.letter === "E" || a.letter === "W", bIsLat = b.letter === "N" || b.letter === "S";
  if (aIsLon !== bIsLat && (a.letter && b.letter)) return null;
  const [lat, lon] = aIsLon || bIsLat ? [b.value, a.value] : [a.value, b.value];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

export const MAX_POINTS = 50;
/** One location per line. An optional name goes first, ending in a colon: "Platform A: 56 12 30 N, 2 10 15 W". */
export function parseList(input: string): { points: Point[]; problems: { line: number; text: string }[]; dropped: number } {
  const points: Point[] = [], problems: { line: number; text: string }[] = [];
  let dropped = 0;
  input.split(/\r?\n/).forEach((raw, i) => {
    const text = raw.trim();
    if (!text) return;
    const named = text.match(/^([^:]*[a-z][^:]*):\s*(.+)$/i);
    const p = parsePoint(text) ?? (named && parsePoint(named[2]));
    if (!p) problems.push({ line: i + 1, text });
    else if (points.length >= MAX_POINTS) dropped++;
    else points.push({ ...p, label: named && !parsePoint(text) ? named[1].trim() : `Point ${points.length + 1}` });
  });
  return { points, problems, dropped };
}

export function toDms(value: number, axis: "lat" | "lon") {
  const total = Math.round(Math.abs(value) * 3600), letter = axis === "lat" ? (value < 0 ? "S" : "N") : (value < 0 ? "W" : "E");
  return `${Math.floor(total / 3600)}°${String(Math.floor(total / 60) % 60).padStart(2, "0")}′${String(total % 60).padStart(2, "0")}″${letter}`;
}
export function distanceKm(a: Omit<Point, "label">, b: Omit<Point, "label">) {
  const r = Math.PI / 180, h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}
