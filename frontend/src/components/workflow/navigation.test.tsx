import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/" }));
import { HomePage } from "../home/HomePage";
import PersonalizePage from "@/app/housing/personalize/page";
import ProfilePage from "@/app/housing/profile/page";
import { WorkflowHeader } from "./WorkflowHeader";

it("offers the two workflow branches from the choice page", () => {
  const html = renderToStaticMarkup(createElement(PersonalizePage));
  expect(html).toMatch(/href="\/housing\/profile\/?"/);
  expect(html).toMatch(/href="\/housing\/?"/);
  expect(html).toContain("Fill out my preferences");
  expect(html).toMatch(/href="\/housing\/?">Open the historical map/);
});
it("profile waits for saved preferences before mounting its autosaving form", () => {
  const html = renderToStaticMarkup(createElement(ProfilePage));
  expect(html).toContain('role="status"');
  expect(html).toContain('Loading saved profile');
  expect(html).not.toContain('<form');
});
it("comparison navigation leads back to the map and the editable profile", () => {
  const html = renderToStaticMarkup(createElement(WorkflowHeader, { compare: true }));
  expect(html).toMatch(/href="\/housing\/?"/);
  expect(html).toMatch(/href="\/housing\/profile\/?"/);
  expect(html).toContain('aria-current="page"');
});

it("landing opens the historical map directly and keeps the recommendations path", () => {
  const html = renderToStaticMarkup(createElement(HomePage));
  expect(html).toMatch(/href="\/housing\/personalize\/?"/);
  expect(html).toMatch(/<a[^>]*href="\/housing\/?">Open the historical map/);
  expect(html).not.toContain("coming next");
});
