/** The fixtures the tests of `claimed-region-overlap.test.ts` share with the tests moved out of it. */

export const TRACKER = "a11ign/a11ign";

export const rowBody = (...files: string[]) => `## Region\n\n\`\`\`\n${files.join("\n")}\n\`\`\`\n`;

export const claimedRow = (number: number, files: string[], { blockedBy = [] as number[], labels = ["in-progress"] } = {}) => ({
  number, labels: labels.map((name) => ({ name })), body: rowBody(...files), blockedBy: { nodes: blockedBy.map((n) => ({ number: n })) },
});

/** #3414's Region, as filed (measured 2026-10-04 off the row's body). */
export const MILESTONES_REGION = [
  "agent-org:src/messaging/sources/milestones.ts", "agent-org:src/messaging/sources/milestones.test.ts",
  "agent-org:src/messaging/config.ts", "agent-org:src/messaging/config.test.ts", "agent-org:src/messaging/selftest/check.ts",
  "agent-org:src/messaging/watch.ts", "agent-org:src/messaging/watch/event.ts", "agent-org:src/messaging/core.ts",
];

/** #3423's Region, as filed: 17 entries. */
export const TELEGRAM_REGION = [
  "agent-org:src/messaging/providers/telegram/send.ts", "agent-org:src/messaging/providers/telegram/send.test.ts",
  "agent-org:src/messaging/answers.ts", "agent-org:src/messaging/answers.test.ts", "agent-org:src/messaging/inbound.ts",
  "agent-org:src/messaging/inbound.test.ts", "agent-org:src/messaging/watch.ts", "agent-org:src/messaging/watch/event.ts",
  "agent-org:src/messaging/core.ts", "agent-org:src/messaging/core.test.ts", "agent-org:src/messaging/listen.ts",
  "agent-org:src/messaging/listen.test.ts", "agent-org:src/messaging/converse.ts", "agent-org:src/messaging/converse.test.ts",
  "agent-org:src/messaging/providers/telegram/poll.test.ts", "agent-org:src/messaging/watch/watch-buttons.test.ts",
  "agent-org:docs/messaging.md",
];

export const claimed3423 = { number: 3423, files: TELEGRAM_REGION, blockedBy: [] as number[] };
