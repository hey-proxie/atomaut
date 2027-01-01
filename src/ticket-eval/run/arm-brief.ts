#!/usr/bin/env node
/**
 * Writes this version's brief for one case: `arm-brief.ts <request.json>`. `eval run` starts it from each arm's own checkout, inside the sandbox, so its request is a contract between
 * versions: a field is only added, never renamed or taken away.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import { evalBrief } from "../../run-eval/worker.ts";
import { BRIEF_FILE } from "../../ticket-mode/worker-files/worker-files.ts";
import type { ArmRequest } from "./arm-brief.types.ts";

/** No host's notes, plugins or lessons: they can hold what was learnt from the ticket, and both arms must differ only in atomaut's own version. */
const NEUTRAL_HOST = { plugins: [], drafts: false, prReview: null, localReview: false, lessons: [], keywords: DEFAULT_KEYWORDS, binDir: "" };

const { ticket, attachments, place, repo, now } = JSON.parse(readFileSync(process.argv[2], "utf8")) as ArmRequest;
const filled = { ...ticket, url: "", status: "Todo", statusOrder: 0, team: "", project: null, priority: 0, parent: null };
writeFileSync(join(place.ticketDir, BRIEF_FILE), evalBrief({ ticket: filled, attachments, parent: null, place, host: NEUTRAL_HOST, repo, now }));
