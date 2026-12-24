# HEY-352: the board's own comments are not feedback when it runs as a GitHub App

`readPullFeedback` leaves out what the board's account wrote, and what an ignored account wrote, under either of GitHub's spellings of an App (`name[bot]` from `gh api user`, `name` from GraphQL). The rule is the one `readReplies` already used, now in `plugins/github/account-match.ts`: a `[bot]` name matches the bare one only for a `Bot`.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test plugins/github/pull-feedback.test.ts plugins/github/replies.test.ts
npm run typecheck
```
