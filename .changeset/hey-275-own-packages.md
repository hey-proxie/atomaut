---
"atomaut": patch
---

A pull request whose `pnpm-lock.yaml` is not the one the host's clone has installed is reviewed on its own packages: the board installs them into the review checkout, from a store inside it, so the acceptance's own `pnpm install` runs there and nothing is written to the clone. When that install fails, a changed lockfile is refused and never reviewed on the clone's packages, and `needs_attention` lists it after 15 minutes. What the board says of a checkout's packages now reaches the reviewer's prompt.
