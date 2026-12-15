HEY-64: a row can name the agent that takes it -- `agent:opencode/<provider/model>` or `agent:codex/<model>` on its first tracker -- and its worker is that product. The row names both kind and model, so nothing host-specific is hardcoded.

`tierOfRow` (`src/wake/release-line-and-seats.ts`) reads the row from its own tracker and checks the label BEFORE any route the tick resolved and before the `tier:haiku` trial. `agentTierProfile` (`src/agent-label.ts`) follows `haikuTierProfile`'s rules; the kinds are first-class entries of the profile table (`src/agent-kinds.ts`, `src/worker-profile.ts`). Every refusal -- two labels, an unknown kind, `agent:claude`, no model, a model that is not `provider/model[#variant]`, `tier:haiku` beside it, the Haiku trial's own refusals -- is logged with its fix and gives the ordinary profile, so a mislabelled row still spawns. A row that cannot be read gets the ordinary profile too and the spawn goes ahead: every label only lowers the worker or swaps its product, so a failed read can only withhold a lowering, never grant one. That is HEY-64's Decision (Chairman, 2026-12-06), pinned on main by `src/packaging/haiku-tier.test.ts:127-128` and on this branch by `src/engineer-route.test.ts` ("a row that cannot be read gets the ORDINARY profile even with a Haiku rung in the route map").

herdr's side follows the kind: `opencode` joins `claude` and `codex` in `HERDR_INTEGRATIONS`, so onboard installs it, doctor fails its row when it is not current, and auto-update re-installs it. A herdr build that prints no `opencode:` line predates OpenCode, so doctor only warns and upkeep never retries the install.

Acceptance:
```bash
pnpm install --frozen-lockfile
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/worker-profile.test.ts src/packaging/haiku-tier.test.ts src/install/herdr-upkeep.test.ts src/install/onboard.test.ts src/install/doctor.test.ts src/engineer-route.test.ts src/review-trust.test.ts
```
