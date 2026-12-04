import type { HistoricalDateRange } from "./historicalDates";

export type PhotoViewport = readonly [west: number, south: number, east: number, north: number];

export type HistoricalPhoto = {
  id: string;
  coordinates: [longitude: number, latitude: number];
  dateRange: HistoricalDateRange;
  title: string;
  description: string;
  image: string;
  thumbnail: string;
  source: string;
  provider: string;
  credit: string;
  licence: string;
  licenceUrl: string;
  context?: {
    category: string;
    significance: string;
    location: string;
    eventDate?: string;
    evidenceUrl?: string;
    photographer: string;
    coordinateSource: string;
    coordinatePrecision: string;
    coordinateConfidence: string;
  };
};

export function groupHistoricalPhotos(photos: HistoricalPhoto[]) {
  const groups = new Map<string, HistoricalPhoto[]>();
  for (const photo of photos) {
    const key = photo.coordinates.join(",");
    const group = groups.get(key);
    if (group) group.push(photo);
    else groups.set(key, [photo]);
  }
  return [...groups.values()];
}

const calendarDate = new Intl.DateTimeFormat("en-CA", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});
const monthYear = new Intl.DateTimeFormat("en-CA", {
  month: "long", year: "numeric", timeZone: "UTC",
});

export function displayCaptureDate([from, to]: HistoricalDateRange) {
  if (from === to) return calendarDate.format(new Date(from));
  if (from.slice(0, 4) === to.slice(0, 4) && from.endsWith("-01-01") && to.endsWith("-12-31")) {
    return from.slice(0, 4);
  }
  if (from.slice(0, 7) === to.slice(0, 7)) return monthYear.format(new Date(from));
  return `${calendarDate.format(new Date(from))} – ${calendarDate.format(new Date(to))}`;
}
