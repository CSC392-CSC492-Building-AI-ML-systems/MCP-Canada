// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TeacherLauncher } from "./TeacherLauncher";

it("moves by dragging, stays within the viewport, and still opens when clicked", async () => {
  const reactEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const originalActEnvironment = reactEnvironment.IS_REACT_ACT_ENVIRONMENT;
  reactEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onOpen = vi.fn();
  try {
    await act(async () => root.render(createElement(TeacherLauncher, { hidden: false, onOpen })));
    const button = container.querySelector("button")!;
    button.setPointerCapture = vi.fn();
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ x: 14, y: 14, width: 120, height: 40 }));

    async function pointer(type: string, clientX: number, clientY: number) {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY });
      Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
      await act(async () => button.dispatchEvent(event));
    }
    const click = async () => act(async () => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));

    await pointer("pointerdown", 20, 20);
    await pointer("pointermove", 2000, -100);
    await pointer("pointerup", 2000, -100);
    await click();
    expect(button.style.left).toBe("100%");
    expect(button.style.top).toBe("0%");
    expect(onOpen).not.toHaveBeenCalled();

    await act(async () => root.render(createElement(TeacherLauncher, { hidden: true, onOpen })));
    expect(button.hidden).toBe(true);
    await act(async () => root.render(createElement(TeacherLauncher, { hidden: false, onOpen })));
    expect(button.style.left).toBe("100%");

    await pointer("pointerdown", 20, 20);
    await pointer("pointermove", 22, 21);
    await pointer("pointerup", 22, 21);
    await click();
    expect(onOpen).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    reactEnvironment.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
  }
});
