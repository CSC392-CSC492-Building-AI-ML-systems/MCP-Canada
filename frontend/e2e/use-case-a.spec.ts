import { expect, test } from "@playwright/test";

/** Use case A (the Rossis): fill in the profile, get ranked suggestions without naming any neighbourhood,
 * open one in the detail view, compare three side by side and ask the AI teacher a question.
 * Covers acceptance criteria A-1, A-2, A-4, A-6 and A-7. Addresses are left blank so the test does not
 * depend on Mapbox; commute rows then show "Address needed". */
test("Use case A: profile → recommendations → detail view → compare 3 → ask the teacher", async ({ page }) => {
  // 1. Profile (A-1): rent budget, optional income, three lifestyle priorities.
  await page.goto("/housing/profile/");
  await page.getByRole("button", { name: "Clear saved profile" }).click();
  await page.getByLabel("Annual household income before tax · optional").fill("96000");
  await page.getByLabel("Max monthly rent").fill("2800");
  for (const priority of ["Family-friendly", "Quiet & residential", "Good school access"]) {
    await page.getByRole("button", { name: priority, exact: true }).click();
  }
  await expect(page.getByText("3 of 3 selected")).toBeVisible();
  await page.getByRole("button", { name: "Find my neighbourhoods →" }).click();

  // 2. Ranked suggestions without entering any neighbourhood names (A-2).
  await expect(page).toHaveURL(/\/housing\/recommended\/?$/);
  const sidebar = page.getByRole("complementary", { name: "Recommended places" });
  const cards = sidebar.getByRole("button", { name: /Match score \d+ out of 100/ });
  await expect(cards.first()).toBeVisible({ timeout: 90_000 });
  expect(await cards.count()).toBeGreaterThanOrEqual(3);

  // 3. Detail view of the top suggestion: score breakdown and plain-language explanation (A-4).
  const topName = (await cards.first().locator("strong").innerText()).trim();
  await cards.first().click();
  await expect(page.locator("#neighbourhood-name")).toHaveText(topName);
  await expect(page.getByRole("heading", { name: /Why this score/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Score breakdown" })).toBeVisible();

  // 4. Compare the recommended places side by side for one shared period (A-6).
  await sidebar.getByRole("button", { name: "Compare all recommended places →" }).click();
  await expect(page).toHaveURL(/\/housing\/compare\//);
  const table = page.getByRole("table", { name: /Neighbourhoods compared/ });
  await expect(table).toBeVisible({ timeout: 90_000 });
  const columns = table.locator("thead th");
  expect(await columns.count() - 1).toBeGreaterThanOrEqual(3); // first header is the row label column
  await expect(table.getByRole("rowheader", { name: /Match score/ })).toBeVisible();
  // Best values are labelled in text, not colour alone.
  await expect(table.locator("td", { hasText: /Best/ }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("heading", { name: "Indicator charts" })).toBeVisible();

  // 5. Ask the AI teacher (A-7). Without an AI key the teacher gives a prepared explanation instead,
  // so the test checks that an answer arrives, not its exact wording.
  const teacher = page.getByRole("complementary", { name: /Your history teacher/ });
  const question = "Why does the top place rank first?";
  await teacher.getByPlaceholder("Ask about the data…").fill(question);
  await teacher.getByRole("button", { name: "Send" }).click();
  const log = teacher.getByRole("log");
  await expect(log.getByText(question)).toBeVisible();
  await expect(teacher.getByRole("button", { name: "Send" })).toBeEnabled({ timeout: 90_000 });
  const answer = log.locator("[aria-busy]").last();
  await expect(answer).toHaveAttribute("aria-busy", "false");
  expect((await answer.innerText()).trim().length).toBeGreaterThan(20);
});
