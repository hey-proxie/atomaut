The `voice-helper` workflow parses again (HEY-231). The self-test step's `run` was a double-quoted scalar followed by more text, which is a YAML syntax error, so GitHub refused the file and no macOS build ran. It is now a literal block scalar, and `helper.test.ts` parses the workflow with `yaml` instead of matching its text, so a syntax error fails the Linux suite.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test plugins/voice/helper.test.ts
python3 -c 'import yaml; yaml.safe_load(open(".github/workflows/voice-helper.yml"))'
```

Mutation: put the old line back (`run: "$VOICE_HELPER_INSTALL_DIR/VoiceHelper.app/Contents/MacOS/VoiceHelper" --self-test`) and both workflow tests fail.
