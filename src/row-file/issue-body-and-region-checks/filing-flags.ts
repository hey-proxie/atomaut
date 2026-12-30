/**
 * The flags of a filing: the ones `gh issue create` takes, and the ones `row-file` owns and strips before `gh` sees them.
 */
import { DEFECT_LABEL } from "../../failures/defect-class-line.ts";

/** `gh issue create --help`'s complete flag surface, long and short forms, plus its two inherited flags. */
export const KNOWN_GH_ISSUE_CREATE_FLAGS = [
  "--assignee=", "-a",
  "--attach=",
  "--blocked-by=",
  "--blocking=",
  "--body=", "-b",
  "--body-file=", "-F",
  "--editor", "-e",
  "--label=", "-l",
  "--milestone=", "-m",
  "--parent=",
  "--project=", "-p",
  "--recover=",
  "--template=", "-T",
  "--title=", "-t",
  "--type=",
  "--web", "-w",
  "--help",
  "--repo=", "-R",
];

/**
 * The flag this file owns, not `gh`'s: `withFiledBy` strips it, so the `gh`-facing list of flags never needs to know it.
 */
export const READY_FLAG = "--ready";

/**
 * `--tracker=<key>` overrides the tracker `rowTracker` reads off the Region. `withFiledBy` strips it, which is why it is not in the `gh`-facing list.
 */
export const TRACKER_FLAG = "--tracker=";

/**
 * `--kind defect` (or `--kind=defect`) adds the `defect` label, which makes a pull request that closes the row owe a `Class:` line. Any other value is refused before anything is filed: a typo must not file an unmarked row the check never reads.
 */
export const KIND_FLAG = "--kind";
/** The labels a `--kind` value adds, by value. */
export const KIND_LABELS = Object.freeze({ defect: DEFECT_LABEL });

/**
 * The one override of the same-title check: a filing run launched twice filed rows twice, and nothing asked whether an open row already had the title. Stripped before `gh` sees it, as `--ready` is.
 */
export const ALLOW_SAME_TITLE_FLAG = "--allow-same-title";

/**
 * `--roadmap=<option>` names the `Roadmap` value a row filed under a roadmap epic is boarded with. Stripped before `gh` sees it, as `--tracker=` is; the epic's value decides whether it is required (`roadmapPlan`), never a list in this file.
 */
export const ROADMAP_FLAG = "--roadmap=";
/** The name of the cross-repository single-select field on the org projects (a11ign#928). Its OPTIONS are read from the project, never copied here. */
export const ROADMAP_FIELD = "Roadmap";
