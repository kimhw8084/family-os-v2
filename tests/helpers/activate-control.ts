import type { Locator, Page } from "@playwright/test";

export async function activateControl(_page: Page, locator: Locator, projectName: string, mode: "click" | "check" = "click"): Promise<void> {
  if (mode === "check") {
    if (projectName.endsWith("mobile")) {
      const parentDepth = await locator.evaluate((element) => {
        let current: HTMLElement | null = element as HTMLElement;
        let depth = 0;
        while (current && !current.matches("label")) {
          current = current.parentElement;
          depth += 1;
        }
        return current ? depth : null;
      });
      if (parentDepth === null) throw new Error("Mobile checkbox must have a visible label touch target");
      let label = locator;
      for (let depth = 0; depth < parentDepth; depth += 1) label = label.locator("xpath=..");
      const touchPoint = await locator.evaluate((element) => {
        const input = element.getBoundingClientRect();
        const label = element.closest("label")?.getBoundingClientRect();
        if (!label || input.width <= 0 || input.height <= 0) return null;
        return { x: input.left + input.width / 2 - label.left, y: input.top + input.height / 2 - label.top };
      });
      if (!touchPoint) throw new Error("Mobile checkbox touch target has no visible bounds");
      await label.tap({ position: touchPoint });
      // WebKit phone emulation can dispatch the touch to a label without
      // synthesizing native label activation. Retry the actual checkbox once
      // only when its checked state proves the first tap did nothing.
      if (!(await locator.isChecked())) await locator.tap();
    } else if (projectName.startsWith("webkit")) {
      await locator.scrollIntoViewIfNeeded();
      await locator.check();
    } else {
      await locator.check();
    }
  } else if (projectName.endsWith("mobile")) {
    await locator.tap();
  } else if (projectName.startsWith("webkit")) {
    // Keyboard activation only works when the target is in the visible tab
    // sequence. Bring the control into view first, as a browser would while
    // tabbing through the page, then exercise its native Enter behavior.
    await locator.scrollIntoViewIfNeeded();
    await locator.focus();
    await locator.press("Enter");
  } else {
    await locator.click();
  }
}
