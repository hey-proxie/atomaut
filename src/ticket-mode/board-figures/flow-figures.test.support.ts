/** HEY-497: a known board state for the figures of "How work flows", and reading the samples sent */
import type { Sample } from "../failure-alerts/remote-write.types.ts";
import type { MergedPull } from "../../plugins/contracts/code-host-merged-pulls.types.ts";
import { retroAnswer } from "../retro-figures/figures.ts";
import type { RetroAnswer, Sources } from "../retro-figures/figures.types.ts";

export const APP = "a11ign/app";
export const WEB = "a11ign/web";
export const at = (day: number, clock = "00:00"): number => Date.parse(`2026-12-${String(day).padStart(2, "0")}T${clock}:00Z`);
/** The last 7 days as they stand on 27 December. */
export const PERIOD = { since: at(20), until: at(27) };

const event = (kind: "queued" | "started" | "planned", clock: string) => ({ ticket: "T-1", repos: ["app"], kind, at: at(25, clock) });

const pull = (number: number): MergedPull => ({
  url: `https://github.com/${APP}/pull/${number}`, repository: APP, number, openedAt: "2026-12-25T10:00:00Z", mergedAt: "2026-12-25T11:00:00Z", firstReviewAt: "2026-12-25T10:10:00Z", approvedAt: null, removals: [],
});

const sendBack = (number: number, kind: "review" | "ci", clock: string) => ({ url: `https://github.com/${APP}/pull/${number}`, kind, at: at(25, clock), head: "h", reason: "untested" as const });

/** A ticket that was queued, planned and built, with a wait on files, two merged pull requests, three send-backs of two and a removal for failed checks. */
export const SOURCES = {
  record: { begun: at(1), events: [event("queued", "01:00"), event("started", "01:30"), event("planned", "01:50")] },
  outcomes: [{ v: 1, run: "T-1@1", ticket: "T-1", at: at(25, "03:00"), model: "opus", effort: "high", repos: ["app"], labels: [], rounds: [{ startedAt: at(25, "02:00"), endedAt: at(25, "02:40"), outcome: "ready-pr" }], final: "ready-pr", needsYou: 0, wallMs: 0, tokens: {} }],
  sendBacks: [sendBack(1, "review", "10:20"), sendBack(1, "ci", "10:30"), sendBack(2, "review", "10:40")],
  waitDays: { since: "2026-12-01", days: { "2026-12-25": { waits: { "T-1>T-9": { key: "T-1", on: "T-9", kind: "files", since: at(25, "01:00"), seen: at(25, "01:06"), merged: false } } } } },
  stalls: [], pulls: [{ repository: APP, pulls: [pull(1), pull(2)] }], removals: [{ url: `https://github.com/${APP}/pull/1`, at: at(25, "10:50"), reason: "failed_checks", test: null }],
  pullsBeforeRead: true, repositories: [APP, WEB], notRead: [],
} as unknown as Sources;

export const answerOf = (more: Partial<Sources> = {}): RetroAnswer => retroAnswer({ ...SOURCES, ...more }, PERIOD);

/** The samples of the metric `name` in `samples`, each as its labels but the name and host, and its value. */
export const valuesOf = (samples: readonly Sample[], name: string): string[] => samples.filter(({ labels }) => labels.__name__ === name)
  .map(({ labels, value }) => `${Object.entries(labels).filter(([key]) => key !== "__name__" && key !== "host").map(([, label]) => label).join(" ")} = ${value}`).toSorted((one, two) => one.localeCompare(two));
