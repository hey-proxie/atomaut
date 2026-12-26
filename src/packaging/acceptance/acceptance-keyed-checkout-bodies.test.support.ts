import type { KeyedCheckoutPaths } from "./acceptance-keyed-checkout-bodies.test.support.types.ts";
/** Test support: the row bodies and the project declaration the keyed-checkout tests judge. */
export const PRIMARY = "/home/agent/repos/a11y-witness";
export const KEYED = "/home/agent/repos/agent-org";
export const OTHER = "/home/agent/repos/acme-widgets";

/** The project declaration with the second tracker: the home tracker (the empty key, first) and agent-org's own. */
export const DECLARATION = {
  schema: 1,
  roles: { dir: "roles" },
  tracker: [
    { key: "", repo: "acme/widgets", board: { owner: "acme", number: 1 } },
    { key: "agent-org", repo: "a11ign/agent-org", board: { owner: "a11ign", number: 2 } },
  ],
  code: [{ key: "", repo: "acme/widgets" }],
  units: { prefix: "acme-", boardReportWorkflow: "board.yml", own: [] },
  vocabulary: {
    labels: { backlog: "backlog", needsChairman: "needs:chairman", outOfRelease: "out-of-release", blocked: "blocked" },
    prefixes: { lane: "lane:", session: "session:", answer: "answer:" },
    milestones: { roadToVersionOne: "Road to one", outOfRelease: "Out of release" },
    lanesFile: "lanes.json",
    templateFields: { acceptance: "Acceptance", closes: "Closes", fleet: "Fleet" },
    fleetQuestion: "Does it need the fleet?",
    resources: [],
  },
};

/**
 * The five row bodies the host-declared cases judge: a keyed org row, the same without a Region, another repository, a Hand-run, and the primary.
 * @param given the scratch checkout and clone the bodies cd into
 * @param given.checkout the primary checkout of the project
 * @param given.clone the clone of the org tracker's repository
 */
export function fiveBodies({ checkout, clone }: KeyedCheckoutPaths): Record<string, string> {
  return {
    keyedRegion: rowBody([`cd ${clone} && node --test src/x.test.ts`]),
    keyedNoRegion: acceptanceOnly([`cd ${clone} && node --test src/x.test.ts`]),
    other: rowBody([`cd ${OTHER} && node --test src/x.test.ts`]),
    handRun: rowBody([`cd ${clone} && node --test src/x.test.ts`], "Hand-run: the host owner runs it.\n\n"),
    primary: rowBody([`cd ${checkout} && ls`]),
  };
}

/**
 * A row body whose Region is `scripts/x.mjs` (an org row when the declaration has no product repository) and whose Acceptance is `lines`.
 * @param lines the commands of the Acceptance block
 * @param extra text placed between the Acceptance and the Open-check, empty by default
 */
export function rowBody(lines: string[], extra = ""): string {
  return `## Region\n\n\`\`\`\nscripts/x.mjs\n\`\`\`\n\n## Acceptance\n\n\`\`\`bash\n${lines.join("\n")}\n\`\`\`\n\n${extra}## Open-check\n\nfalse today.\n`;
}

/**
 * A row with no Region section at all, the shape of the Open-check's own row: `rowTracker` reads it as unreadable, so the org tracker.
 * @param lines the commands of the Acceptance block
 */
export function acceptanceOnly(lines: string[]): string {
  return `## Acceptance\n\n\`\`\`bash\n${lines.join("\n")}\n\`\`\`\n\n## Open-check\n\nfalse today.\n`;
}
