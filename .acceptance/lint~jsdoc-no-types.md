Every `jsdoc/no-types` report in the tree is fixed -- 4,178 across 252 files -- by stripping the type from each JSDoc tag and keeping the words. Comments only, no code changes: the leaf-token stream (the parser AST, which carries no comment nodes) of all 252 files is identical to before, and every changed diff line is a comment line.

The type came off the tag and what the tag said stays: destructured and inline-type parameters gained nested dotted `@param bundle.prop` tags under their bundle tag (the rule binds tags positionally, so a nested chain sits under the existing tag name), a description comes from the doc's own prose where it has one, else from a type word, else from the property name; and the single-line docs the rule reports were expanded faithfully -- the primary `@param` keeps the entire rest of its line verbatim as its description -- because promoting the swallowed same-line tags would create empty-description `@param`s, which `clean-code-book/no-redundant-comments` always flags (an empty description "repeats the name"). One doc line that could not expand inside its file's 500-line budget (`harness` in `src/messaging/selftest.test.ts`, 501 lines with no `max-lines` entry) was deleted instead: it said nothing but `@param [options]`, and no rule requires a doc on a function.

`eslint-suppressions.json` drops the rule's 252 entries -- all 4,178 instances -- and the 7 stale `clean-code-book/jsdoc-names-every-parameter` entries (12 instances) the nested tags happened to satisfy: 70,840 suppressed instances down to 66,009, 259 entries gone, nothing grown.

Acceptance:
```bash
npm run typecheck
npm run lint
node -e 'const s = require("./eslint-suppressions.json"); const e = Object.entries(s).filter(([, r]) => r["jsdoc/no-types"]); if (e.length !== 0) throw new Error("expected no jsdoc/no-types entries: " + JSON.stringify(e)); console.log("jsdoc/no-types: 0 entries")'
```

Mutation: put a type back on one tag -- `@param {string} draft` at `src/board-record.ts:97` -- and `npx eslint src/board-record.ts` fails with the rule's `Types are not permitted on @param`; take the `{string}` back out, and the file passes again. The rule's 252 suppression entries are gone, so a single re-typed tag fails the tree's lint the same way.

Consumer-declaration: none -- no host file key or contract changes; the change is comments only, proven by the leaf-token comparison above.