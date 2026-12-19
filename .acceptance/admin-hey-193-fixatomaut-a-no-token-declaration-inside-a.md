A `no-token:` declaration written in a block-comment header (` * no-token: <name> -- <reason>`, `/** no-token: <name> */`, `/* no-token: <name> */`) is now read by `noTokenHeaders` like the `//` form: it exempts when it holds, is named wrong when the entry calls the function, and a block line that starts like a declaration but cannot be read is refused at its own line (HEY-193). Before, such a file was neither read nor refused and was still charged `token`.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/packaging/acceptance-commands.test.ts src/lib/blank-comments-gh-readers.test.ts
```

Mutation: restore `NO_TOKEN_CANDIDATE` to the `//`-only pattern and the four HEY-193 cases in `acceptance-commands.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes.
