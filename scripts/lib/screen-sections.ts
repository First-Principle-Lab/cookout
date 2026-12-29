import type { Page } from "@playwright/test";
import type { Screen } from "./screens.ts";

const SECTIONS = [
  { channels: ["deploys"], collapsed: false, id: 1, name: "Projects" },
  { channels: [], collapsed: true, id: 2, name: "Later" },
];

const MEMBERS = 'nav a[href="#/people"]';

interface Sectioned {
  readonly page: Page;
  readonly sections: boolean;
}

interface Dragged {
  readonly page: Page;
  readonly screen: Screen;
  readonly timeout: number;
}

async function dragOnScreen({ page, screen, timeout }: Dragged): Promise<void> {
  if (typeof screen.drag !== "string" || typeof screen.dragOver !== "string") {
    return;
  }
  const target = page.locator(screen.dragOver);
  await target.waitFor({ timeout });
  await page.locator(screen.drag).hover({ timeout });
  await page.mouse.down();
  await page.locator(MEMBERS).hover({ timeout });
  await target.hover({ timeout });
  await page.locator('nav [data-dropping="true"]').waitFor({ timeout });
}

async function withSections({ page, sections }: Sectioned): Promise<void> {
  if (!sections) {
    return;
  }
  await page.route("**/v1/sections", async (route) => {
    await route.fulfill({ json: { sections: SECTIONS } });
  });
}

export { dragOnScreen, withSections };
