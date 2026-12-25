import "ol/ol.css";
import Feature from "ol/Feature";
import OlMap from "ol/Map";
import Overlay from "ol/Overlay";
import View from "ol/View";
import { defaults as controls } from "ol/control/defaults";
import ScaleLine from "ol/control/ScaleLine";
import { createEmpty, extend } from "ol/extent";
import GeoJSON from "ol/format/GeoJSON";
import LineString from "ol/geom/LineString";
import PointGeom from "ol/geom/Point";
import Draw from "ol/interaction/Draw";
import TileLayer from "ol/layer/Tile";
import VectorLayer from "ol/layer/Vector";
import { fromLonLat, toLonLat, transformExtent } from "ol/proj";
import { get as projection } from "ol/proj";
import OSM from "ol/source/OSM";
import TileWMS from "ol/source/TileWMS";
import VectorSource from "ol/source/Vector";
import XYZ from "ol/source/XYZ";
import { getLength } from "ol/sphere";
import CircleStyle from "ol/style/Circle";
import Fill from "ol/style/Fill";
import Stroke from "ol/style/Stroke";
import Style from "ol/style/Style";
import Text from "ol/style/Text";
import type { Point } from "./coords";
import type { Feature as WmsFeature, LonLatBox } from "./wms";

const MAGENTA = "#a3125f", WHITE = "#ffffff", INK = "#17262f";
const HOME: LonLatBox = [-18, 48.5, 5, 62.5];
const still = matchMedia("(prefers-reduced-motion: reduce)");

export function createMap(target: HTMLElement, wms: string) {
  const depth = new TileLayer({ source: new XYZ({ url: "https://tiles.emodnet-bathymetry.eu/2020/baselayer/web_mercator/{z}/{x}/{y}.png", maxZoom: 12, crossOrigin: "anonymous", attributions: 'Sea depth: <a href="https://emodnet.ec.europa.eu/en/bathymetry">EMODnet Bathymetry</a>' }) });
  const street = new TileLayer({ visible: false, source: new OSM({ crossOrigin: "anonymous" }) });
  const chosen = new VectorLayer({ source: new VectorSource(), zIndex: 900, style: [new Style({ stroke: new Stroke({ color: WHITE, width: 7 }) }), new Style({ stroke: new Stroke({ color: MAGENTA, width: 3 }), fill: new Fill({ color: "rgba(163,18,95,.10)" }), image: new CircleStyle({ radius: 7, fill: new Fill({ color: MAGENTA }), stroke: new Stroke({ color: WHITE, width: 2 }) }) })] });
  const pins = new VectorLayer({ source: new VectorSource(), zIndex: 950, style: (f) => new Style({ image: new CircleStyle({ radius: 12, fill: new Fill({ color: INK }), stroke: new Stroke({ color: WHITE, width: 2 }) }), text: new Text({ text: String(f.get("number")), font: '700 12px "Atkinson Hyperlegible Next", sans-serif', fill: new Fill({ color: WHITE }) }) }) });
  const ruler = new VectorLayer({ source: new VectorSource(), zIndex: 940, style: new Style({ stroke: new Stroke({ color: INK, width: 2.5, lineDash: [8, 6] }) }) });
  const view = new View({ center: fromLonLat([-6, 56]), zoom: 5, minZoom: 3, maxZoom: 15 });
  const map = new OlMap({ target, view, layers: [depth, street, ruler, chosen, pins], controls: controls({ zoom: false, rotate: false, attributionOptions: { collapsible: false } }).extend([new ScaleLine({ minWidth: 100 })]) });
  const layers = new Map<string, TileLayer<TileWMS>>();
  const move = (extent: LonLatBox, maxZoom = 11) => view.fit(transformExtent(extent, "EPSG:4326", "EPSG:3857"), { padding: [48, 48, 64, 48], maxZoom, duration: still.matches ? 0 : 350 });

  const past: { centre: number[]; zoom: number }[] = [];
  let here: { centre: number[]; zoom: number } | null = null, goingBack = false;
  const watchers: (() => void)[] = [];
  map.on("moveend", () => {
    const now = { centre: view.getCenter()!, zoom: view.getZoom()! };
    if (here && !goingBack && (Math.abs(here.zoom - now.zoom) > 0.05 || Math.hypot(here.centre[0] - now.centre[0], here.centre[1] - now.centre[1]) > view.getResolution()! * 20)) past.push(here);
    goingBack = false; here = now; watchers.forEach((w) => w());
  });

  let busy = 0, failed = false, draw: Draw | null = null;
  const loading: ((busy: boolean, failed: boolean) => void)[] = [];
  const label = h2("ruler-label"), overlay = new Overlay({ element: label, positioning: "bottom-center", offset: [0, -10] });
  map.addOverlay(overlay);

  return {
    map, view,
    onMove: (w: () => void) => { watchers.push(w); },
    onLoading: (w: (busy: boolean, failed: boolean) => void) => { loading.push(w); },
    centre: () => toLonLat(view.getCenter()!) as [number, number],
    zoom: () => view.getZoom()!,
    zoomBy: (d: number) => view.animate({ zoom: view.getZoom()! + d, duration: still.matches ? 0 : 200 }),
    home: () => move(HOME),
    fit: move,
    go: (lon: number, lat: number, zoom = 9) => { view.setCenter(fromLonLat([lon, lat])); view.setZoom(zoom); },
    canGoBack: () => past.length > 0,
    back: () => { const p = past.pop(); if (p) { goingBack = true; view.animate({ center: p.centre, zoom: p.zoom, duration: still.matches ? 0 : 250 }); } },
    background: (which: "depth" | "street" | "none") => { depth.setVisible(which === "depth"); street.setVisible(which === "street"); },

    /** Draws the visible layers, the first in the list on top. */
    show(list: { id: string; opacity: number; params: Record<string, string | undefined> }[]) {
      for (const [id, l] of layers) if (!list.some((x) => x.id === id)) { map.removeLayer(l); layers.delete(id); }
      list.forEach(({ id, opacity, params }, i) => {
        let l = layers.get(id);
        if (!l) {
          const source = new TileWMS({ url: wms, params: { LAYERS: id, TILED: true, VERSION: "1.3.0", FORMAT: "image/png" }, serverType: "geoserver", crossOrigin: "anonymous", projection: projection("EPSG:3857")!, attributions: 'Map layers: <a href="https://jncc.gov.uk/mpa-mapper">JNCC</a>' });
          const tell = () => loading.forEach((w) => w(busy > 0, failed));
          source.on("tileloadstart", () => { if (!busy) failed = false; busy++; tell(); });
          source.on("tileloadend", () => { busy--; tell(); });
          source.on("tileloaderror", () => { busy--; failed = true; tell(); });
          l = new TileLayer({ source }); layers.set(id, l); map.addLayer(l);
        }
        l.setOpacity(opacity); l.setZIndex(100 + list.length - i);
        const source = l.getSource()!, now = source.getParams();
        if (now.CQL_FILTER !== params.CQL_FILTER || now.viewParams !== params.viewParams) source.updateParams({ CQL_FILTER: params.CQL_FILTER, viewParams: params.viewParams });
      });
    },
    highlight(features: WmsFeature[]) {
      const s = chosen.getSource()!; s.clear();
      if (features.length) s.addFeatures(new GeoJSON().readFeatures({ type: "FeatureCollection", features }) as Feature[]);
    },
    setPins(points: Point[], zoomTo: boolean) {
      const s = pins.getSource()!; s.clear();
      s.addFeatures(points.map((p, i) => new Feature({ geometry: new PointGeom(fromLonLat([p.lon, p.lat])), number: i + 1 })));
      if (zoomTo && points.length) { const e = createEmpty(); s.getFeatures().forEach((f) => extend(e, f.getGeometry()!.getExtent())); view.fit(e, { padding: [80, 80, 80, 80], maxZoom: 9, duration: still.matches ? 0 : 350 }); }
    },
    measuring: () => draw !== null,
    measure(on: boolean, done: (text: string) => void) {
      if (draw) { map.removeInteraction(draw); draw = null; }
      ruler.getSource()!.clear(); overlay.setPosition(undefined);
      if (!on) return;
      draw = new Draw({ source: ruler.getSource()!, type: "LineString", style: new Style({ stroke: new Stroke({ color: INK, width: 2.5, lineDash: [8, 6] }), image: new CircleStyle({ radius: 5, fill: new Fill({ color: INK }) }) }) });
      draw.on("drawstart", (e) => {
        ruler.getSource()!.clear();
        e.feature.getGeometry()!.on("change", (c) => { const g = c.target as LineString; label.textContent = lengthText(getLength(g)); overlay.setPosition(g.getLastCoordinate()); });
      });
      draw.on("drawend", (e) => done(lengthText(getLength(e.feature.getGeometry()!))));
      map.addInteraction(draw);
    },
    /** Copies the map as it looks now into one picture. */
    picture(): Promise<HTMLCanvasElement> {
      return new Promise((resolve) => {
        map.once("rendercomplete", () => {
          const [w, ht] = map.getSize()!, out = document.createElement("canvas"), ratio = devicePixelRatio;
          out.width = w * ratio; out.height = ht * ratio;
          const c = out.getContext("2d")!; c.fillStyle = WHITE; c.fillRect(0, 0, out.width, out.height);
          target.querySelectorAll<HTMLCanvasElement>(".ol-layer canvas, canvas.ol-layer").forEach((canvas) => {
            if (!canvas.width) return;
            c.globalAlpha = Number((canvas.parentNode as HTMLElement).style.opacity || canvas.style.opacity || 1);
            const m = canvas.style.transform.match(/^matrix\(([^(]*)\)$/)?.[1].split(",").map(Number) ?? [canvas.clientWidth / canvas.width, 0, 0, canvas.clientHeight / canvas.height, 0, 0];
            c.setTransform(...(m.map((n) => n * ratio) as [number, number, number, number, number, number])); c.drawImage(canvas, 0, 0);
          });
          resolve(out);
        });
        map.renderSync();
      });
    },
    metresPerPixel: () => view.getResolution()!,
  };
}
export type MpaMap = ReturnType<typeof createMap>;
export const lengthText = (m: number) => `${(m / 1000).toFixed(m < 10_000 ? 2 : 1)} km (${(m / 1852).toFixed(m < 18_520 ? 2 : 1)} nautical miles)`;
function h2(cls: string) { const d = document.createElement("div"); d.className = cls; return d; }
