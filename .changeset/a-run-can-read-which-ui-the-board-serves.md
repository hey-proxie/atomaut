---
"agent-org": minor
---

New command `agent-org ticket:ui-served [--json]`: prints which UI build the board of this tool folder serves at `/` (its folder, the release it came from, the title of its root page and of the page it redirects to) and that `/next` leads to `/`, read from the files the board serves from, with no board key, no route called and nothing written. With no build it says so and that the board shows its Updating page, and exits 1. A verifier run's brief names it.
