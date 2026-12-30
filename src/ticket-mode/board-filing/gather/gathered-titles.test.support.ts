/**
 * HEY-609: the ten findings the a11ign board filed on 2026-12-30 at 00:01Z, read by the owner from the tickets and the finders' `found-on-path.json`: each title verbatim, the run that found it, the repository it named, and the
 * sentence of its description that names a page. Link markup is left out. A11-1140 and A11-1145 name none, so their description here is a stand-in. A11-1143's sentence is cut as the answer cut it.
 */
import type { GatherRule } from "../../settings/index.types.ts";
import type { TenFinding } from "./gathered-titles.test.support.types.ts";

/** a11ign's rule, as the guide gives it. */
export const A11IGN_RULE: GatherRule = { name: "saved page", repository: "a11ign/announcement-emulator", title: String.raw`\b1[89][0-9]{3}\b`, description: String.raw`\b(saved|frozen) page 1[89][0-9]{3}\b` };

const EMULATOR = "a11ign/announcement-emulator";
const NO_PAGE = "Names no saved page.";

export const TEN: readonly TenFinding[] = [
  { key: "A11-1140", run: "A11-1021", repository: "a11ign/screenreader-worker", title: "screenreader-worker: a dialog inside a frame is dated late by however long its report takes to arrive", description: NO_PAGE },
  { key: "A11-1141", run: "A11-1027", repository: EMULATOR, title: "Foresay says the link's address after a list's first link on 18141 (lists 3)", description: "Saved page 18141 (`/savings`), `lists` 3, both Chromium builds." },
  { key: "A11-1142", run: "A11-1023", repository: EMULATOR, title: "Foresay: 18128's search combo box is sometimes read collapsed where the boxes say expanded", description: "18128 (irs.gov forms page), Tab `stops #2`: the boxes say the search combo box `focused, expanded`, Foresay sometimes says `focused, collapsed`." },
  { key: "A11-1143", run: "A11-1023", repository: EMULATOR, title: "Foresay: 18115's first three Tab stops are sometimes said off screen where the boxes do not", description: "18115 (businessinsider), 159 build, `stops #1` to `#3` (the skip, search and account links at the top): one of 3 `--only` readings made for A11-1023 (2026-12-27) said `off screen` at all thr" },
  { key: "A11-1144", run: "A11-1031", repository: EMULATOR, title: "production_exam.sh score stops on a host-only archive when a page's records hold a public IP address", description: "Seen in A11-1031: both records of port 19132 (who.is) print the visitor's address." },
  { key: "A11-1145", run: "A11-1031", repository: EMULATOR, title: "An exam's host frozen-pages-real.json can hold every gate-passed page, and `read` then reads them all", description: NO_PAGE },
  { key: "A11-1146", run: "A11-1027", repository: EMULATOR, title: "Foresay can tell a Tab stop before the page's focusin, and then says nothing of off screen (18146 stops 0)", description: "Saved page 18146, `stops` 0 (`Monday, Dec 14, link`)." },
  { key: "A11-1147", run: "A11-1030", repository: EMULATOR, title: "18506's skip links gain or lose \"off screen\" between readings of the same code", description: "Where: `announcement-emulator`, saved page 18506, `stops` 0 and 1 (`Skip to Content`, `Skip to Footer`)." },
  { key: "A11-1148", run: "A11-1028", repository: EMULATOR, title: "18679 links 84 and 85 are missed on Chromium 160 on main 7ba73696 and agreed on 214c8a86", description: "**Where:** frozen page 18679 (production exam 5), `dev_loop.sh --only`, Chromium 160.0.8195.19, NVDA 2026.3.2 record." },
  { key: "A11-1149", run: "A11-1054", repository: EMULATOR, title: "Foresay's tree has no nameless button that NVDA stops at (18679, Tab stop 38)", description: "In owner-12, both builds, `stops` 38 of page 18679 is `button, focused` on the boxes and missing from Foresay: the button has no name and is not in Foresay's tree." },
];

/** The three of the ten that are filed as today. */
export const FILED_AS_TODAY: readonly string[] = ["A11-1140", "A11-1144", "A11-1145"];
