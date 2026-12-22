---
"atomaut": patch
---

An acceptance that starts with `pnpm install` no longer leaves a pull request without a verdict. The reviewer's prompts say that an install command counts as met when the pull request changes no `pnpm-lock.yaml`, and that every other command still runs. The worker's brief and the shipped house notes say to leave install commands out of the `Acceptance:` block.
