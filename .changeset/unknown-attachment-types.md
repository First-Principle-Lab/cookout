---
"@ai-hero/cookout": patch
---

The SDK, the CLI and the web app now read a message whose attachment has a `contentType` they don't know, from a newer server, instead of refusing it with `bad_response`. The web app shows such an attachment as a file to download. `AttachmentContentType` now takes any string beside the types it names.
