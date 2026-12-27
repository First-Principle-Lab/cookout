import { adminClient, newIdentity } from "./people.ts";
import { test as base, expect } from "@playwright/test";
import { inPane, inThread } from "./regions.ts";
import type { Page } from "@playwright/test";
import { logInToChannels } from "./login.ts";
import { probeFixtures } from "./probe.ts";
import { unique } from "./names.ts";

const test = base.extend(probeFixtures);

const LONG = "Which day do we release, and who is around to watch it go out to every board that updates itself?";
const MAX_WIDTH = 320;
const GONE = 999_999_999;

interface Linked {
  readonly closed: string;
  readonly missing: string;
  readonly open: string;
  readonly path: string;
}

async function postTopics(channel: string): Promise<Linked> {
  const admin = adminClient();
  await admin.createChannel({ name: channel });
  const { message: titled } = await admin.createMessage({ channel, text: "Is Friday fine?" });
  await admin.setThreadTitle(titled.id, "Release day");
  const { message: done } = await admin.createMessage({ channel, text: LONG });
  await admin.closeThread(done.id);
  return {
    closed: `#${channel}/${String(done.id)}`,
    missing: `#${channel}/${String(GONE)}`,
    open: `#${channel}/${String(titled.id)}`,
    path: `#/channels/${channel}/threads/${String(titled.id)}`,
  };
}

async function openShortlinks(page: Page, home: string): Promise<Linked> {
  const linked = await postTopics(`${home}-topics`);
  await adminClient().createChannel({ name: home });
  const text = `See ${linked.open}, ${linked.closed} and ${linked.missing}.`;
  await adminClient().createMessage({ channel: home, text });
  const { token } = await newIdentity({ kind: "human", name: `${home}-reader` });
  await logInToChannels({ page, token });
  await page.goto(`/#/channels/${home}`);
  return linked;
}

test("Shortlinks show as chips with their Threads' titles, a closed one struck through and cut off, and one to no Thread as plain text", async ({
  page,
}) => {
  const { missing } = await openShortlinks(page, unique("browser-shortlink-shown"));
  const message = inPane(page).getByRole("feed", { exact: true, name: "Messages" }).getByRole("article");
  const open = message.getByRole("link", { exact: true, name: "Release day" });
  const closed = message.getByRole("link", { exact: true, name: LONG });

  await expect(open).toBeVisible();
  await expect(closed).toBeVisible();
  await expect(open.getByText("Release day", { exact: true })).toHaveCSS("text-decoration-line", "none");
  await expect(closed.getByText(LONG, { exact: true })).toHaveCSS("text-decoration-line", "line-through");
  await expect(closed).toHaveCSS("width", `${String(MAX_WIDTH)}px`);
  await expect(message.getByText(`See Release day, ${LONG} and ${missing}.`, { exact: true })).toBeVisible();
});

test("a Shortlink's chip names its channel and ID in a tooltip, and clicking it opens the Thread", async ({ page }) => {
  const { open, path } = await openShortlinks(page, unique("browser-shortlink-open"));
  const chip = inPane(page).getByRole("link", { exact: true, name: "Release day" });

  await chip.focus();

  await expect(page.getByRole("tooltip", { exact: true, name: open })).toBeVisible();

  await chip.click();

  await expect(inThread(page).getByText("Is Friday fine?", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${path}$`, "u"));
});
