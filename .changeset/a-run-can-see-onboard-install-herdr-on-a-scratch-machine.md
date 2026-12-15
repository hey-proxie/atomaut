---
"agent-org": minor
---

New command `agent-org onboard:herdr-check <dir>`: runs onboard's herdr step (the real one, against the pinned herdr release) on a scratch machine under `<dir>` that has no herdr, and prints onboard's `Installed herdr` line, what the scratch binary prints for `--version`, and doctor's `herdr` and `herdr version` rows read there. It touches only `<dir>`, never the host's herdr, services or shell files, so a verifier run can see a fresh install on a host that already has herdr. It exits 1 when the download is refused (with onboard's `herdr was not installed:` line and the hand command) or a row is not ok.
