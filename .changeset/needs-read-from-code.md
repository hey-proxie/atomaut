---
"atomaut": minor
---

What a test needs is read from its code, and no longer from a comment. The acceptance check ignores `// requires:` and `// writes:`: a test that asks whether its checkout is shallow is still refused without `History: full`, and any other test runs, and fails with its own reason when something is missing. The end-to-end tests that keep their programs ending on time are listed in `scripts/slow-core/ends-on-time.ts`, in place of a `// slow-core:` comment.
