# Acceptance: talking over a reply is checked again on more of the voice

```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp pnpm -s exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/listen-voiceprint.test.ts
```

Seen 2026-12-17: the owner's attempts to talk over replies scored 0.1 to 0.2 against a 0.22 threshold on the first 700 ms, and none cut the reply. The new test refuses the first 700 ms and cuts on the next check; it fails on main.
