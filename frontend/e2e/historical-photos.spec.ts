import { expect, test, type Page } from "@playwright/test";
import type { HistoricalPhoto } from "../src/lib/historicalPhotos";

const earlyPhoto: HistoricalPhoto = {
  "id": "commons-53164711",
  "title": "Fake tilt-shift, black creek and lawrence - panoramio",
  "description": "Fake tilt-shift, black creek and lawrence",
  "coordinates": [
    -79.489582,
    43.705022
  ],
  "dateRange": [
    "2002-06-14",
    "2002-06-14"
  ],
  "image": "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/67/Fake_tilt-shift%2C_black_creek_and_lawrence_-_panoramio.jpg/330px-Fake_tilt-shift%2C_black_creek_and_lawrence_-_panoramio.jpg",
  "thumbnail": "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/67/Fake_tilt-shift%2C_black_creek_and_lawrence_-_panoramio.jpg/330px-Fake_tilt-shift%2C_black_creek_and_lawrence_-_panoramio.jpg",
  "source": "https://commons.wikimedia.org/wiki/File:Fake_tilt-shift,_black_creek_and_lawrence_-_panoramio.jpg",
  "provider": "Wikimedia Commons",
  "credit": "shanhitex",
  "licence": "CC BY 3.0",
  "licenceUrl": "https://creativecommons.org/licenses/by/3.0",
  context: {
    category: "Architecture", location: "Black Creek and Lawrence",
    significance: "Shows the streetscape around Black Creek and Lawrence in 2002.",
    photographer: "shanhitex", coordinateSource: "https://commons.wikimedia.org/",
    coordinatePrecision: "source geotag", coordinateConfidence: "provider-reported",
  },
};
const stationPhoto: HistoricalPhoto = {
  id: "commons-90788157",
  title: "Toronto Union Station",
  description: "Union Station, Toronto.",
  coordinates: [-79.379611, 43.645927],
  dateRange: ["2010-06-01", "2010-06-01"],
  thumbnail: "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/1b/Toronto_Union_Station_%289841374213%29.jpg/330px-Toronto_Union_Station_%289841374213%29.jpg",
  image: "https://upload.wikimedia.org/wikipedia/commons/1/1b/Toronto_Union_Station_%289841374213%29.jpg",
  source: "https://commons.wikimedia.org/wiki/File:Toronto_Union_Station_(9841374213).jpg",
  provider: "Wikimedia Commons", credit: "City of Toronto",
  licence: "CC BY 2.0", licenceUrl: "https://creativecommons.org/licenses/by/2.0/",
};

async function openExplorer(page: Page) {
  // Exercise Mapbox's renderer and camera with repeatable responses.
  await page.route("https://api.mapbox.com/styles/v1/mapbox/standard?**", route => route.fulfill({ json: {
    version: 8,
    sources: {},
    layers: [{ id: "background", type: "background", paint: { "background-color": "#e5e9e1" } }],
  } }));
  await page.route("**/api/catalog/", route => route.fulfill({ status: 503, json: { error: "Catalog unavailable" } }));
  await page.route("**/api/historical-photos/?**", route => {
    const params = new URL(route.request().url()).searchParams;
    const [west, south, east, north] = (params.get("bbox") ?? "").split(",").map(Number);
    const from = params.get("from") ?? "";
    const to = params.get("to") ?? "";
    const photos = [earlyPhoto, stationPhoto].filter(({ coordinates: [lng, lat], dateRange: [first, last] }) =>
      west <= lng && lng <= east && south <= lat && lat <= north && first <= to && last >= from);
    return route.fulfill({ json: { photos } });
  });
  await page.goto("/housing/");
}

async function selectTimelineYear(page: Page, year: number) {
  const slider = page.getByRole("slider", { name: "Timeline year" });
  await slider.focus();
  const current = Number(await slider.inputValue());
  for (let step = current; step !== year; step += current < year ? 1 : -1) {
    await slider.press(current < year ? "ArrowRight" : "ArrowLeft");
  }
  await expect(slider).toHaveValue(String(year));
}

test("the timeline updates pins and the aerial checkbox follows the selected year", async ({ page }) => {
  const thumbnailRequests: string[] = [];
  await page.route(earlyPhoto.thumbnail, route => {
    thumbnailRequests.push(route.request().url());
    return route.fulfill({ contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64") });
  });
  await page.route("https://gis.toronto.ca/**/MapServer/tile/**", route => route.fulfill({ status: 404 }));
  await openExplorer(page);
  await page.getByRole("button", { name: "2000", exact: true }).click();
  await selectTimelineYear(page, 2002);
  const earlyPin = page.getByRole("button", { name: "1 historical photo near Fake tilt-shift, black creek and lawrence - panoramio" });
  await expect(earlyPin).toBeAttached();
  expect(thumbnailRequests).toEqual([]);
  await page.getByRole("button", { name: "Show photo locations" }).click();
  await earlyPin.hover();
  await expect.poll(() => thumbnailRequests.length).toBe(1);
  await expect(page.getByText("Shows the streetscape around Black Creek and Lawrence in 2002.")).toBeVisible();
  await expect(page.getByText(/Architecture · Black Creek and Lawrence/)).toBeVisible();

  await page.getByRole("button", { name: /^Layers/ }).click();
  const aerial = page.getByRole("checkbox", { name: /Aerial imagery/ });
  await expect(aerial).not.toBeChecked();
  await aerial.check();
  const population = page.getByRole("checkbox", { name: /^Population/ });
  await expect(population).not.toBeChecked();
  await population.check();
  await expect(aerial).not.toBeChecked();
  await aerial.check();
  await expect(page.getByRole("group", { name: "Map layers" }).getByText("Showing 2003 imagery for 2002")).toBeVisible();
  await expect(earlyPin).toBeAttached();

  const tileRequest = page.waitForRequest(request => request.url().includes("/cot_ortho_2009_color_10cm/MapServer/tile/"));
  await selectTimelineYear(page, 2009);
  await tileRequest;
  await expect(earlyPin).toHaveCount(0);
  await selectTimelineYear(page, 2010);
  await page.getByRole("button", { name: "Search all Toronto" }).click();
  await expect(page.getByRole("button", { name: "1 historical photo near Toronto Union Station" })).toBeAttached();
  await expect(earlyPin).toHaveCount(0);
});

test("touch opens a photo and a failed image leaves attribution available", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, viewport: { width: 400, height: 850 } });
  try {
    const page = await context.newPage();
    await page.route(earlyPhoto.thumbnail, route => route.abort());
    await openExplorer(page);
    await page.getByRole("button", { name: "2000", exact: true }).tap();
    await selectTimelineYear(page, 2002);
    await page.getByRole("button", { name: "Show photo locations" }).tap();
    await page.getByRole("button", { name: "1 historical photo near Fake tilt-shift, black creek and lawrence - panoramio" }).tap();
    await expect(page.getByText("Photo unavailable", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "shanhitex" })).toBeVisible();
    await page.getByRole("button", { name: "Close photo preview" }).tap();
    await expect(page.getByText("Photo unavailable", { exact: true })).toHaveCount(0);
  } finally {
    await context.close();
  }
});
