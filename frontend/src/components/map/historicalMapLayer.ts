import type { Map, MapSourceDataEvent, ErrorEvent } from "mapbox-gl";
import type { AvailableHistoricalDataset } from "@/lib/historicalImagery";

const EXTENT = "history-extent";
const BEFORE = "neighbourhood-casing";
export type HistoricalMapStatus = "loading" | "ready" | "outside" | "zoom" | "error";

export function mountHistoricalLayers(map: Map, dataset: AvailableHistoricalDataset, onStatus: (status: HistoricalMapStatus) => void) {
  const { bounds, data } = dataset;
  const [west, south, east, north] = bounds;
  const corners = [[west, north], [east, north], [east, south], [west, south]];
  const sourceId = `history-${dataset.id}`;
  let failed = false;

  const updateStatus = () => {
    const center = map.getCenter();
    if (center.lng < west || center.lng > east || center.lat < south || center.lat > north) {
      onStatus("outside");
      return;
    }
    // The raster grid uses 256px tiles. Mapbox’s viewport zoom uses 512px.
    if (map.getZoom() < data.minzoom - 1) {
      onStatus("zoom");
      return;
    }
    if (failed) {
      onStatus("error");
      return;
    }
    onStatus(map.isSourceLoaded(sourceId) ? "ready" : "loading");
  };
  const onSource = ({ sourceId: id }: MapSourceDataEvent) => {
    if (id === sourceId) updateStatus();
  };
  const onError = (event: ErrorEvent) => {
    const id = (event as ErrorEvent & { sourceId?: string }).sourceId;
    if (id !== sourceId) return;
    failed = true;
    updateStatus();
  };

  const attribution = `<a href="${dataset.source}">${dataset.attribution}</a>`;
  map.addSource(sourceId, {
    type: "raster", tiles: [data.tiles], tileSize: 256, bounds,
    minzoom: data.minzoom, maxzoom: data.maxzoom, attribution,
  });
  map.addLayer({
    id: sourceId, type: "raster", source: sourceId, slot: "middle",
    paint: { "raster-fade-duration": 0 },
  }, BEFORE);

  map.addSource(EXTENT, { type: "geojson", data: { type: "LineString", coordinates: [...corners, corners[0]] } });
  map.addLayer({
    id: EXTENT, type: "line", source: EXTENT, slot: "middle",
    paint: { "line-color": "#e7aa45", "line-width": 2, "line-dasharray": [3, 2] },
  }, BEFORE);

  map.on("sourcedata", onSource);
  map.on("idle", updateStatus);
  map.on("moveend", updateStatus);
  map.on("error", onError);
  updateStatus();

  return () => {
    map.off("sourcedata", onSource);
    map.off("idle", updateStatus);
    map.off("moveend", updateStatus);
    map.off("error", onError);
    for (const id of [EXTENT, sourceId]) {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }
  };
}
