`docs/guide/ticket-mode.md` now documents the repeating plan step's `Partial:` grammar, `pass <N> of step <S> (repeats)`, in a paragraph after the numbered-steps paragraph (HEY-200).

Acceptance:
```bash
grep -n 'pass <N> of step <S> (repeats)' docs/guide/ticket-mode.md
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/readme-pages.test.ts
```

Mutation: delete the new paragraph and the grep finds nothing.

Consumer-declaration: none -- documentation only.
