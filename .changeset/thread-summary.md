---
"@ai-hero/cookout": minor
---

The SDK's `getThreadSummary(messageId)` (`GET /v1/messages/:id/thread/summary`) reads a thread's channel, title, text and closed state without its replies. Shortlink chips use it, so a page with many Shortlinks no longer fetches whole threads, and reads each linked thread once.
