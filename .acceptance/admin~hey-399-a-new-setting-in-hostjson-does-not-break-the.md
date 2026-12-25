# HEY-399 step 2: the host file has a format number, and the previous release can read it

`formatVersion` counts the shapes of `host.json` (ADR 0032). An update runs each numbered migration once, with the file before it kept, and waits while a live run is on a version that cannot read the new form.
`doctor` has a `host file format` row, and a file of a newer format is read with a warning. A test runs the previous release's readers over the file this version writes. The last one needs the release tags.

Acceptance:

```bash
git fetch -q --tags origin
node --import ./src/test-host/test-host-setup.ts --test src/install/migration/host-format.test.ts src/install/migration/release-rule.test.ts src/install/doctor/rows/host-format-rows.test.ts src/install/doctor/rows/unknown-setting-rows.test.ts src/ticket-mode/settings/settings-unknown.test.ts src/install/update-units.test.ts src/install/onboard.test.ts src/ticket-mode/config-schema/config-schema.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/install/migration/previous-release.e2e.test.ts
```
