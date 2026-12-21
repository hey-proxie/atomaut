The Settings page installs telegram, and switches the messaging back to it from voice, by asking for `tokenFile` and `chairmanFile` in the install's dialog (HEY-239): a manifest's `atInstall` names each setting and its suggestion, `pluginHealth` offers Install with `installSettings`, and `runAction` writes the `settings` of an install in the same change as `provider` and `enabled`.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/plugins/health.test.ts src/plugins/page-actions.test.ts src/plugins/registry.test.ts
pnpm --dir ui exec rstest run src/plugins
```

Mutation: make `planSwitch` ignore `given` and the voice-to-telegram cases in `page-actions.test.ts` fail (the reader refuses the missing `tokenFile`); drop `isGivenAtInstall` from `entryOf` and the telegram cases in `health.test.ts` fail.

Consumer-declaration: none -- `atInstall` is an optional manifest field; no host file key or contract changes.
