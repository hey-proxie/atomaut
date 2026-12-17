// @ts-check
// module: the 51 filings a host held on 2026-12-17, as `held-filings.json` would list them (HEY-160) -- real titles, so the grouping rule is tuned and pinned on what workers write
//
// 45 are held by the daily cap of 10 agent-filed tickets and 6 name an escalation item's area. Four of them say one thing, that the agents host's pnpm 12 breaks `installed-layout.test.ts` and `pnpm install`: HEY-28's, HEY-110's, HEY-128's and HEY-130's.
import { findingHash } from "./found.ts";
import type { HeldEntry, HeldWhy } from "./held.ts";

/** One held filing of the run `runKey`, as the pass records it: its id is the finding's, its `since` is null as a finding's is. */
const held = (runKey: string, title: string, why: HeldWhy, escalation: string | null): HeldEntry => ({ id: `found:${runKey}:${findingHash(title)}`, title, runKey, why, escalation, since: null });

/** The 51 held filings, in the order the host held them. */
export const REAL_HELD: readonly HeldEntry[] = [
  held("HEY-77", "ai-server has no jq, so 104 tests skip there and a worker cannot check those changes before CI", "escalation", "frozen"),
  held("HEY-70", "fix(plugins): the Settings page cannot switch messaging back to telegram from voice, because a switch gives no files", "escalation", "reserved"),
  held("HEY-110", "fix(agent-org): the tool-version agreement reads host.json's tool checkout as a runner on a host that runs the installed tool, so host:check can report a runner that runs nothing", "cap", null),
  held("HEY-110", "test(agent-org): installed-layout.test.ts (a) fails under `npm run` on a host whose pnpm is 12.x, not the pinned 10.34.5", "cap", null),
  held("HEY-102", "fix(messaging): on a ticket-only host, messaging:check, pair, record, reply, watch-list and the listener's walk-through readers read project.json through the blank checkout root", "cap", null),
  held("HEY-102", "fix(plugins): the voice plugin's setting rows on the Plugins and Settings pages name project.json and messaging.<name> on a ticket-only host", "cap", null),
  held("HEY-111", "fix(install): browsersPath reads PLAYWRIGHT_BROWSERS_PATH=0 and ignores XDG_CACHE_HOME, so the Chromium check can report a browser missing that is there", "cap", null),
  held("HEY-111", "test(agent-org): a test run still reaches the real gh on a host with an App-authenticated wrapper; add a run-wide guard", "cap", null),
  held("HEY-17", "fix(agent-org): the hook lets a run start `agent-org ticket:pair`, which mints a browser pairing code without naming the key file or a route", "escalation", "access"),
  held("HEY-28", "pnpm 12 on the agents host cannot install or `pnpm exec` atomaut, which pins pnpm 10.34.5", "cap", null),
  held("HEY-123", "agent-org update never rewrites the instance and ui units, so a unit change does not reach an installed host until `agent-org start` is run again", "cap", null),
  held("HEY-123", "A plugin refused at start exits 1, so the instance and ui are restarted every 10 s for a missing tracker key or an unknown plugin", "cap", null),
  held("HEY-126", "fix(agent-org): liveBackgroundWork does not count a Workflow launch, so a run waiting on one reads as having no background work", "cap", null),
  held("HEY-126", "fix(agent-org): background work killed by a restart or reseat can stay `live` in the transcript, holding the board's idle rescue until the wait deadline", "cap", null),
  held("HEY-128", "fix(agent-org): check:changed counts a .test.tsx file as a suite test, but no suite runs it", "cap", null),
  held("HEY-128", "fix(agent-org): under the agents host's pnpm 12, installed-layout.test.ts fails and a fresh pnpm install is refused", "cap", null),
  held("HEY-133", "fix(atomaut): a `no-token:` declaration inside a block comment is silently ignored, so 13 test files that declare one are charged a token", "cap", null),
  held("HEY-132", "A run handed a round while a watch is reading it loses that pass's arm bot ask and check rerun records", "cap", null),
  held("HEY-135", "bug(atomaut): a planner's round marks a changed ticket as briefed without showing the Decisions change, so the next worker round does not open with it", "cap", null),
  held("HEY-135", "feat(atomaut): the run log does not say that a Decisions round was dropped before it started", "cap", null),
  held("HEY-137", "fix(atomaut): the pre-PR review gate refuses a command that only mentions a git push or commit", "cap", null),
  held("HEY-137", "fix(atomaut): a fresh ticket worktree cannot pnpm install for 24 hours after a dependency bump, so its worker cannot run check:changed", "escalation", "access"),
  held("HEY-122", "fix(ci-spend): a re-run that starts and finishes between two sweeps is never counted in the ticket's CI minutes", "cap", null),
  held("HEY-122", "chore(test): merge=union on settings.test.ts joins two appended test blocks into a syntax error", "cap", null),
  held("HEY-140", "docs(ticket-mode): the guide does not say how a repeating plan step words its Partial line", "cap", null),
  held("HEY-130", "fix(agent-org): installed-layout.test.ts fails on a host whose PATH pnpm is 12", "cap", null),
  held("HEY-26", "fix(ci-spend): a workflow run still in progress when its pull request merges is never read as completed, so its CI minutes are never counted", "cap", null),
  held("HEY-127", "lab's run-job.yml writes lab job records under ~/.cache/a11ign whatever the host's stateDir, so a stateDir host never wakes on a finished lab job", "cap", null),
  held("HEY-139", "fix(board): a blocked run whose pane reads no dialog raises a needs-you card and logs nothing about what it read", "cap", null),
  held("HEY-139", "fix(host): pnpm's pre-run install refuses a @a11ign/toolchain published under 24h ago and empties the worktree's node_modules", "escalation", "access"),
  held("HEY-30", "The first sidebar click to a section a tab has not drawn yet shows a skeleton, so HEY-30's \"page draws\" row fails on it", "cap", null),
  held("HEY-30", "The page draw report counts a skeleton that is inside a hidden parent", "cap", null),
  held("HEY-31", "The agents host cannot see a11ign/auth-capture-check, so its pull request #1 gets no base-merge line", "escalation", "access"),
  held("HEY-138", "fix(board): the board's own detector tickets (stalled, ticketless pull, workflow not starting) are still filed on the old board for a moved repository", "cap", null),
  held("HEY-138", "fix(board): a finding routed to the board that owns a moved repository gets no duplicate search there", "cap", null),
  held("HEY-138", "docs(ticket-mode): describe move_ticket and a moved repository's tickets in the ticket-mode guide", "cap", null),
  held("HEY-32", "The agents host (ai-server) has no tailscale, so the board and terminals serves on :9443 and :9444 are not there to read", "escalation", "access"),
  held("HEY-33", "A verifier run cannot say an After-merge check is to be read again later", "cap", null),
  held("HEY-42", "fix(agent-org): request-thread-repeat fails when its test instance does not start", "cap", null),
  held("HEY-143", "fix(pr-open): a later step on the same branch is told to create the .acceptance file an earlier step already merged", "cap", null),
  held("HEY-143", "feat(a11ign): dev-loop and round readers take their worker count from $AGENT_ORG_BUDGET_JOBS", "cap", null),
  held("HEY-143", "test(agent-org): suite-slot-hold reads the stub's `proceeded` file before the slot is written in it, and fails CI", "cap", null),
  held("HEY-144", "Voice helper: check whether music or video, no longer ducked, is heard as speech or barges in over a reply", "cap", null),
  held("HEY-144", "The voice-helper macOS build has never completed: re-run it on a macOS runner", "cap", null),
  held("HEY-46", "perf(agent-org): local lint, typecheck and test commands are 71% of a worker's tool time", "cap", null),
  held("HEY-43", "fix(agent-org): a repeated wait whose first reading is past its deadline is marked woken, and no prompt is sent", "cap", null),
  held("HEY-147", "fix(toolchain): the shared rstest config sets testTimeout and hookTimeout to 0, so any repository's test run can hang for ever", "cap", null),
  held("HEY-147", "fix(agent-org): a killed run of suite-slot-hold.test.ts leaves a SIGSTOPped slot holder alive for days", "cap", null),
  held("HEY-45", "test(voice): the voice plugin's tests leave their vhw-* and vhd-* directories in /tmp, and they are most of its entries", "cap", null),
  held("HEY-154", "fix(agent-org): about 190 leaf modules (plugin contracts, plugins/manifest.ts, lib/attempt.ts, the board-view cluster) each select over half the suite in check:changed", "cap", null),
  held("HEY-146", "Reviewer: a `not convinced` re-review the door refuses at an equal patch after a rebase is retried every 15 minutes, with no stand-off recorded", "cap", null),
];
