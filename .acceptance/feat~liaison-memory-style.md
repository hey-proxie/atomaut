# Acceptance: the liaison remembers across restarts and uses the style skill

```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp pnpm -s exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/liaison/seat-memory.test.ts src/ticket-mode/liaison/seat.test.ts -t "continues|style"
```

A seat started again after its first conversation is started with `--continue`; a first start is not. With `tickets.liaison.styleSkill: "human-writing"`, the seat's folder has a `CLAUDE.md` naming the skill for chat and spoken replies, and it is removed when the setting is.
