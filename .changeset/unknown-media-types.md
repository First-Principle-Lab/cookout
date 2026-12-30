---
"@ai-hero/cookout": patch
---

The SDK, the CLI and the web app now read a message whose attachment has a `mediaType` they don't know, from a newer server, instead of refusing it with `bad_response`. The web app shows such an attachment as a file to download. An attachment's `mediaType` is now an `AttachmentMediaType`: a `MediaType` or any other string.
