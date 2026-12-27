---
"@ai-hero/cookout": minor
---

If you host your own board, you can now find attachments that went missing and see what attachments take up. `cookout asset-store check` lists the attachments and avatars the database names whose bytes are gone from the asset store, on `disk` or `s3`, and what is stored that nothing names any more, such as the attachments of deleted messages. `cookout asset-store usage` prints the total size, each channel's, and the 10 largest attachments. Both are for admins and change nothing. The board also checks each time it starts, and logs one warning with the count when any are missing, such as after a redeploy without its volume. On S3, the access key now needs permission to list the bucket too; without it the board still starts, with a warning that it couldn't check.
