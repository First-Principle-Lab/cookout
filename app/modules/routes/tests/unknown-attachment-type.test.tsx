import type { Attachment, CookoutClient, NewAttachment, TopLevelMessage } from "../../sdk/index.ts";
import { expect, it } from "vitest";
import { adminClient } from "./identities.ts";
import { hillsPng } from "../../testing/index.ts";
import { inPane } from "./regions.ts";
import { openWithClockStopped } from "./clock.ts";
import { postedWithFiles } from "./attachment-posts.ts";
import { within } from "@testing-library/react";

const PHOTO: NewAttachment = { bytes: hillsPng(), name: "hills.avif" };
const NOTES: NewAttachment = { bytes: new TextEncoder().encode("the notes"), name: "notes.txt" };
const NEWER_TYPES = new Map([
  [PHOTO.name, "image/avif"],
  [NOTES.name, "text/plain"],
]);

function fromNewerServer(message: TopLevelMessage): TopLevelMessage {
  const attachments: Attachment[] = [];
  for (const attachment of message.attachments ?? []) {
    const contentType = NEWER_TYPES.get(attachment.name) ?? attachment.contentType;
    attachments.push({ ...attachment, contentType });
  }
  return { ...message, attachments };
}

function newerServersClient(): CookoutClient {
  const client = adminClient();
  return {
    ...client,
    listMessages: async (channel, query) => {
      const page = await client.listMessages(channel, query);
      return { ...page, messages: page.messages.map((message) => fromNewerServer(message)) };
    },
  };
}

function downloads(): readonly string[] {
  const links: string[] = [];
  for (const link of inPane().getAllByRole("link", { name: /hills\.avif|notes\.txt/u })) {
    links.push(`${link.getAttribute("download") ?? ""} ${link.getAttribute("href") ?? ""}`);
  }
  return links;
}

it("an attachment of a content type the web app doesn't know shows as a download chip, even an image's", {
  timeout: 5000,
}, async () => {
  expect.hasAssertions();

  const channel = "web-attachments-unknown";
  await adminClient().createChannel({ name: channel });
  const { attachments = [] } = await postedWithFiles({
    attachments: [PHOTO, NOTES],
    channel,
    client: adminClient(),
    text: "From a newer server",
  });
  const close = openWithClockStopped({ client: newerServersClient(), hash: `#/channels/${channel}` });
  const list = await inPane().findByRole("list", { name: "Attachments" });

  expect(downloads()).toStrictEqual(attachments.map(({ id, name }) => `${name} /v1/assets/${id}`));
  expect(within(list).queryByRole("img")).toBeNull();

  close();
});
