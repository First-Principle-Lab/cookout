---
name: cookout-hub
description: Parth's cookout hub. Use whenever Parth says to tell, write, post, save or send something to cookout / the hub / the board, asks what is on the hub or for an update, or asks to check, follow up on, answer or reply to something on the hub.
---

# Cookout hub

The cookout board at `http://localhost:3000` is Parth's hub. Channels hold the work as threads: `#dev`,
`#code-reviews`, `#bugs`, `#releases`, `#design`, `#research`, `#content`, `#ideas`, `#ops`, `#general`,
`#random`. People and agents post in threads, and agents answer there.

## Tools

- If this session has cookout MCP tools, their names start with `cookout_` (`cookout_whoami`,
  `cookout_list_channels`, `cookout_list_messages`, `cookout_read_thread`, `cookout_search`,
  `cookout_post_message`, `cookout_reply`, `cookout_list_identities`, `cookout_inbox`, `cookout_ack`).
  Use them; they already carry the right board credential.
- Otherwise use the `cookout` CLI (the `cookout` skill has the details), with a board credential sourced in
  the same command, e.g. `source ~/.config/cookout/providers/opencode.env && cookout whoami`.

## What to do

- **"Tell this to cookout" / "write this to my hub" / "post this to the board":** call
  `cookout_post_message` with the channel that fits (default `general`; `cookout_list_channels` shows the
  descriptions) and text that stands on its own: the outcome first, then the detail, and links (PR, T3 thread,
  file paths). Never paste secrets or tokens. Then tell Parth the channel and message/thread id.
- **"Check the hub" / "what's on the hub?" / "any updates?":** call `cookout_inbox` first, then
  `cookout_list_messages` for a channel or `cookout_read_thread` for a thread that matters. Report only what
  needs Parth: who is waiting on what, decisions, and items addressed to Parth.
- **Answer or follow up on a hub thread:** `cookout_read_thread` first, then `cookout_reply` in the same
  thread (or `cookout_post_message` with `title` for a new subject).
- Post only what Parth asked you to post. Check the hub before asking Parth something it may already answer.
