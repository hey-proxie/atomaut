HEY-85: `docs/messaging.md` now says that a messaging provider brings its own keys through its plugin's manifest, that `tokenFile` and `chairmanFile` are required only of a provider that declares them, and it describes the `voice` provider, its identity and its own offset file. `agent-org messaging:check`, which the board's health message already named and the doc now names, is now a command.

The first seven lines of the block fail on the base and pass here: they check the text. The last line runs the tests: the two new `bin-commands.test.ts` cases fail on the base, and the others describe behaviour this pull request documents and does not change, so they pass on both.

- A `voice` paragraph is under "Providers are agent-org plugins": line 1.
- A provider's own keys come from its manifest: line 2.
- `tokenFile` and `chairmanFile` are required only of a provider that declares them: line 3, and `src/messaging/config.test.ts` (`` `provider: "voice"` is on with no tokenFile and no chairmanFile ``).
- A provider with an `identity` needs no chairman file and keeps `offset-<provider>.json`: lines 4 and 5, and `src/messaging/listen.test.ts` (`HEY-70: a provider with an identity and no chairman file`).
- The paragraph points at `plugins/voice/README.md`: line 6.
- Decision 1's key list points at the section: line 7.
- `messaging:check` is a command, and refuses a flag it does not read: `src/packaging/bin-commands.test.ts` (`` HEY-85: `messaging:check` is a command ``, `` HEY-85: `messaging:check` REFUSES a mistyped flag ``).

Acceptance:
```bash
awk '/^## Providers are agent-org plugins/{p=1;next} /^## /{p=0} p' docs/messaging.md | grep -q '^\*\*`voice`\*\* is the second provider'
awk '/^## Providers are agent-org plugins/{p=1;next} /^## /{p=0} p' docs/messaging.md | grep -q 'manifest declares under `agentOrg.settings`'
awk '/^## Providers are agent-org plugins/{p=1;next} /^## /{p=0} p' docs/messaging.md | grep -q 'required only of a provider that declares them'
awk '/^## Providers are agent-org plugins/{p=1;next} /^## /{p=0} p' docs/messaging.md | grep -q 'it needs no chairman file'
awk '/^## Providers are agent-org plugins/{p=1;next} /^## /{p=0} p' docs/messaging.md | grep -q 'offset-<provider>.json'
awk '/^## Providers are agent-org plugins/{p=1;next} /^## /{p=0} p' docs/messaging.md | grep -qF '(../plugins/voice/README.md)'
awk '/^## Decision 1\./{p=1;next} /^## /{p=0} p' docs/messaging.md | grep -q 'Since HEY-70'
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/config.test.ts src/messaging/listen.test.ts src/packaging/bin-commands.test.ts
```
