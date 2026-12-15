---
"agent-org": patch
---

The import walk the tick runs before any install is now the one in `@a11ign/toolchain` 0.17.3: it reads comments through a scanner that knows strings, so an import written after a `/*` inside a string (`const glob = "agent/*";`) is followed, not blanked up to the next `*/`. `src/lib/local-import-closure.ts` is re-copied from that release, and `src/lib/blank-comments.ts`, which it reads through, is now a declared copy of the toolchain's, compared with it by `bootstrap-copies-match-toolchain.test.ts`. The dependency floor moves to `@a11ign/toolchain` 0.17.3.
