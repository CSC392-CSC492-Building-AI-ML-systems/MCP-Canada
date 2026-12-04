// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { ComparisonPlacePicker } from "./ComparisonPlacePicker";

it("filters neighbourhoods and selects a match without submitting the comparison", async () => {
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  function Picker() {
    const [value, setValue] = useState("");
    return createElement(ComparisonPlacePicker, {
      value, onChange: setValue,
      options: [{ id: "annex", name: "Annex" }, { id: "west", name: "West Humber–Clairville" }],
    });
  }

  try {
    await act(async () => root.render(createElement(Picker)));
    const input = container.querySelector("input")!;
    await act(async () => input.focus());
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(2);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "humber clair");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(1);
    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(input.value).toBe("West Humber–Clairville");
    expect(input.getAttribute("aria-expanded")).toBe("false");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    environment.IS_REACT_ACT_ENVIRONMENT = previous;
  }
});
