import type { Map } from "mapbox-gl";
import { expect, it, vi } from "vitest";
import { aerialDatasetForTimelineYear, AVAILABLE_HISTORICAL_DATASETS, historicalDataset } from "@/lib/historicalImagery";
import { mountHistoricalLayers } from "./historicalMapLayer";

it("loads just the selected vintage and removes its layers and listeners when switching years", () => {
  const sources = new Set<string>();
  const layers = new Set<string>();
  const map = {
    getCenter: vi.fn(() => ({ lng: -79.4, lat: 43.66 })),
    getZoom: vi.fn(() => 12),
    isSourceLoaded: vi.fn(() => false),
    addSource: vi.fn((id: string) => sources.add(id)),
    addLayer: vi.fn(({ id }: { id: string }) => layers.add(id)),
    getSource: vi.fn((id: string) => sources.has(id)),
    getLayer: vi.fn((id: string) => layers.has(id)),
    removeLayer: vi.fn((id: string) => layers.delete(id)),
    removeSource: vi.fn((id: string) => sources.delete(id)),
    on: vi.fn(),
    off: vi.fn(),
  };
  const status = vi.fn();
  const remove2005 = mountHistoricalLayers(map as unknown as Map, historicalDataset(2005)!, status);
  expect(status).toHaveBeenLastCalledWith("loading");
  expect(sources).toEqual(new Set(["history-toronto-aerial-2005", "history-extent"]));

  remove2005();
  expect(sources.size).toBe(0);
  expect(layers.size).toBe(0);
  expect(map.off.mock.calls).toEqual(map.on.mock.calls);

  map.getCenter.mockReturnValue({ lng: -80, lat: 43 });
  const remove2003 = mountHistoricalLayers(map as unknown as Map, historicalDataset(2003)!, status);
  expect(sources).toEqual(new Set(["history-toronto-aerial-2003", "history-extent"]));
  expect(status).toHaveBeenLastCalledWith("outside");
  remove2003();
});

it("offers only imagery from 2000 onward", () => {
  expect(AVAILABLE_HISTORICAL_DATASETS.map(({ year }) => year)).toEqual([
    2003, 2005, 2009, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2020, 2021, 2022, 2023, 2024, 2025,
  ]);
  expect(AVAILABLE_HISTORICAL_DATASETS.every(({ year }) => year >= 2000)).toBe(true);
  expect(historicalDataset(1999)).toBeUndefined();
});


it("uses the closest supported survey for each timeline year", () => {
  expect(Array.from({ length: 27 }, (_, i) => aerialDatasetForTimelineYear(2000 + i)?.year)).toEqual([
    2003, 2003, 2003, 2003, 2005, 2005, 2005, 2009, 2009, 2009,
    2011, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2020,
    2020, 2021, 2022, 2023, 2024, 2025, 2025,
  ]);
  expect(aerialDatasetForTimelineYear(1999)).toBeUndefined();
  expect(aerialDatasetForTimelineYear(2027)).toBeUndefined();
});
