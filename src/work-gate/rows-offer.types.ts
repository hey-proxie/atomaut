import type { EmergencyIgnored, EmergencyPriorityOption } from "./cause-parts/emergency-priority-reading.types.ts";
import type { Yielding } from "./vocabulary.types.ts";

/** What the offer hierarchy needs beyond the rows: who the chairman's rows are, whose label was refused, and the milestone ranking. EVERY FIELD IS OPTIONAL: absent is not asked. */
export interface OfferHierarchy {
  chairmanRows?: ReadonlySet<number>;
  /** `recorded` (#730): the gate wrote this label's ledger line, or found it written. Absent is not recorded: the order then asks `ceo` to type it. */
  ignored?: ChairmanIgnoredLabel[];
  milestoneRanking?: readonly string[];
  /** #5032: the rows whose `priority:emergency` is HONOURED this tick -- ahead of the chairman's -- and the labels that were not. Absent is not asked. */
  emergencyRows?: ReadonlySet<number>;
  emergencyIgnored?: EmergencyIgnored[];
}

/** A `priority:chairman` label that the chairman's login did not add, with who added it. */
export interface ChairmanIgnored {
  number: number;
  actor: string | null;
}

/** An ignored chairman label, as the offer records it: `recorded` says the gate wrote the ledger line, or found it written (#730). */
export interface ChairmanIgnoredLabel extends ChairmanIgnored {
  recorded?: boolean;
}

/** What `readChairmanPriority` reads: the verified chairman rows, the labels ignored, and the rows whose history could not be read. */
export interface ChairmanReading {
  chairmanRows: Set<number>;
  ignored: ChairmanIgnored[];
  unread: number[];
}

/** Who added a chairman label, from the row's history; `null` when no event shows it. */
export interface ChairmanLabeller {
  actor: string | null;
}

/** The inputs of `emergencyHierarchyNow`: the emergency option, the runner, the state directory and the time. */
export interface EmergencyHierarchyOptions {
  emergency: EmergencyPriorityOption;
  run?: (commandArguments: string[]) => string;
  stateDir: string;
  now: number;
}

/** A branch on `origin` that a replacement names, with its head and the closed-unmerged pull requests that were closed on it. */
export interface ReplacedBranch {
  branch: string;
  head: string;
  prs: number[];
}

/** A row a claim sentence is written for: its number, and the key and repository of its tracker when it is not the primary's. */
export interface ClaimableRow {
  number: number;
  repoKey?: string;
  repo?: string;
}

/** The inputs of `rowOrderOf`: the row, the branches it replaces, and the hierarchy. */
export interface RowOrderInput {
  row: any;
  branches: ReplacedBranch[] | undefined;
  hierarchy?: OfferHierarchy;
}

/** The head of a row order: who it is for, and what tier it is in. */
export interface OrderHeadInput {
  owner: string | null;
  emergency: boolean;
  chairman: boolean;
  branches: ReplacedBranch[] | undefined;
}

/** The inputs of `rowPrompt`: the row, its tier, and the branches it replaces. */
export interface RowPromptInput {
  row: any;
  emergency: boolean;
  chairman: boolean;
  branches: ReplacedBranch[] | undefined;
}

/** The inputs of `hierarchyOrders`: the yields, and the open rows and pull requests the holders are found in. */
export interface HierarchyOrdersInput {
  yielding: Yielding[];
  openRows: any[];
  prs: any[];
}

/** The rows and pull requests a yielded holder is looked up in. */
export interface YieldContext {
  openRows: any[];
  prs: any[];
}
