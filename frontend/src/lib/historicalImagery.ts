import { FIRST_HISTORY_YEAR, LAST_HISTORY_YEAR } from "./historicalDates";

type Bounds = [number, number, number, number];

export type HistoricalDataset = {
  id: string;
  year: number;
  title: string;
  bounds: Bounds;
  attribution: string;
  source: string;
  licence: { name: string; url: string };
  data: { tiles: string; minzoom: number; maxzoom: number };
};

const cityBounds: Bounds = [-79.679954, 43.54838, -79.070213, 43.910049];
const cityLicence = {
  name: "Open Government Licence – Toronto",
  url: "https://open.toronto.ca/open-data-licence/",
};

function cityAerial(year: number, service: string): HistoricalDataset {
  const source = `https://gis.toronto.ca/arcgis/rest/services/basemap/${service}/MapServer`;
  return {
    id: `toronto-aerial-${year}`, year, title: "Aerial imagery", bounds: cityBounds,
    attribution: "City of Toronto", source, licence: cityLicence,
    data: { tiles: `${source}/tile/{z}/{y}/{x}`, minzoom: 10, maxzoom: 23 },
  };
}

export const AVAILABLE_HISTORICAL_DATASETS: HistoricalDataset[] = [
  cityAerial(2003, "cot_ortho_2003_greyscale_8cm"),
  cityAerial(2005, "cot_ortho_2005_color_20cm"),
  cityAerial(2009, "cot_ortho_2009_color_10cm"),
  cityAerial(2011, "cot_ortho_2011_color_10cm"),
  cityAerial(2012, "cot_ortho_2012_color_5cm"),
  cityAerial(2013, "cot_ortho_2013_color_8cm"),
  cityAerial(2014, "cot_ortho_2014_color_8cm"),
  cityAerial(2015, "cot_ortho_2015_color_8cm"),
  cityAerial(2016, "cot_ortho_2016_color_8cm"),
  cityAerial(2017, "cot_ortho_2017_color_8cm"),
  cityAerial(2018, "cot_ortho_2018_color_8cm"),
  cityAerial(2020, "cot_ortho_2020_color_8cm"),
  cityAerial(2021, "cot_ortho_2021_color_8cm"),
  cityAerial(2022, "cot_ortho_2022_color_8cm"),
  cityAerial(2023, "cot_ortho_2023_color_10cm"),
  cityAerial(2024, "cot_ortho_2024_color_8cm"),
  cityAerial(2025, "cot_ortho_2025_color_8cm"),
];

export type AvailableHistoricalDataset = (typeof AVAILABLE_HISTORICAL_DATASETS)[number];

export function historicalDataset(year: number) {
  return AVAILABLE_HISTORICAL_DATASETS.find(dataset => dataset.year === year);
}

export function aerialDatasetForTimelineYear(year: number) {
  if (!Number.isInteger(year) || year < FIRST_HISTORY_YEAR || year > LAST_HISTORY_YEAR) return undefined;
  // Surveys are ordered oldest to newest. An equal distance favours the newer survey.
  return AVAILABLE_HISTORICAL_DATASETS.reduce<HistoricalDataset | undefined>((closest, dataset) =>
    !closest || Math.abs(dataset.year - year) <= Math.abs(closest.year - year) ? dataset : closest,
  undefined);
}
