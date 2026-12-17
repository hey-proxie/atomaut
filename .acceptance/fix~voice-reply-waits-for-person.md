# Acceptance: a reply does not start over the person

```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp pnpm -s exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/send.test.ts
```

Seen 2026-12-17 17:41: what the owner said reached the liaison in three pieces, two seconds apart, and the reply to the first started while they were saying the third. The new test holds a reply while the speaker hears the person and says it once they stop; it fails on main.
