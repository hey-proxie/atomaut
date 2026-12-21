# HEY-230: media speech over the helper

The listener logs a barge-in cut and an awake forward (length and level, never words), and the README says that with `voiceprint` off, other apps' speech is heard as the person's.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test plugins/voice/listen-media.test.ts plugins/voice/listen.test.ts plugins/voice/listen-voiceprint.test.ts
grep -q "Other apps' sound is not turned down while the helper listens" plugins/voice/README.md
```
