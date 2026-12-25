/** What the map shows. Staff edit this; the website code never changes. */
export type FilterOption = string | { label: string; value: string };
export interface Filter { attribute: string; label: string; match: "contains" | "equals" | "view-parameter"; options: FilterOption[] }
export interface LayerConfig {
  id: string; title: string; description: string; metadata: string | null; download: string | null;
  visible: boolean; opacity: number; extent: [number, number, number, number] | null; siteSources: { layer: string; field: string }[]; keyLayer: string; keyMatched: boolean; filters: Filter[];
}
export interface MapConfig { version: number; wms: string; guidance: string; groups: { title: string; layers: LayerConfig[] }[] }
export interface Site {
  name: string; field: string; code: string | null; layer: string; type: string; waters: string | null;
  extent: [number, number, number, number]; habitat: string[]; species: string[]; geology: string[];
}
export interface Publication { version: number; when: string; note: string; config: MapConfig }

const DRAFT = "mpa-draft", HISTORY = "mpa-history";
const read = <T>(key: string): T | null => { try { return JSON.parse(localStorage.getItem(key) ?? "null") as T | null; } catch { return null; } };

export const store = {
  draft: () => read<MapConfig>(DRAFT),
  saveDraft: (c: MapConfig) => localStorage.setItem(DRAFT, JSON.stringify(c)),
  history: () => read<Publication[]>(HISTORY) ?? [],
  publish(config: MapConfig, note: string) {
    const past = store.history();
    const version = (past.at(-1)?.version ?? 1) + 1;
    localStorage.setItem(HISTORY, JSON.stringify([...past, { version, when: new Date().toISOString(), note, config: { ...config, version } }]));
    localStorage.removeItem(DRAFT);
    return version;
  },
  reset() { localStorage.removeItem(DRAFT); localStorage.removeItem(HISTORY); },
};

export const loadOriginal = async (): Promise<MapConfig> => (await fetch("./config.json")).json();
export const loadSites = async (): Promise<Site[]> => (await fetch("./sites.json")).json();

/** Draft in preview, otherwise the latest version published in this browser, otherwise the original. */
export async function loadConfig(): Promise<{ config: MapConfig; state: "draft" | "demo" | "live" }> {
  if (new URLSearchParams(location.search).has("draft")) {
    const draft = store.draft();
    if (draft) return { config: draft, state: "draft" };
  }
  const latest = store.history().at(-1);
  return latest ? { config: latest.config, state: "demo" } : { config: await loadOriginal(), state: "live" };
}
export const allLayers = (c: MapConfig) => c.groups.flatMap((g) => g.layers);
