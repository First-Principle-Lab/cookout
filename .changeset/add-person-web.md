---
"@ai-hero/cookout": minor
---

The web app covers onboarding a second person. An admin gets **Add person** in Members, which shows the new person's one-time login link. A login link opened in a browser where someone is already logged in asks before it switches people, and your own link isn't used up. The menu on your own name in the sidebar has **Log out**. The SDK gains `showLoginLink`, and the API `POST /v1/login-links/show`.
