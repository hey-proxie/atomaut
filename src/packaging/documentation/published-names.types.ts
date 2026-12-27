import type { OrgSidePullRequest, OrgSideVerdict, ShadowAcceptance } from "../../specs/acceptance-commands.ts";
import type { AcceptanceSource } from "../../specs/acceptance-file.ts";
import type { CodeRepository, HomeProject, HomeWhere, ProjectDeclaration, Tracker } from "../../project/project-config.ts";

/** Every type that moved to a types file and that a published entry point still has to give, each imported from that entry point. */
export type PublishedTypes = {
  acceptanceSource: AcceptanceSource;
  codeRepository: CodeRepository;
  homeProject: HomeProject;
  homeWhere: HomeWhere;
  orgSidePullRequest: OrgSidePullRequest;
  orgSideVerdict: OrgSideVerdict;
  projectDeclaration: ProjectDeclaration;
  shadowAcceptance: ShadowAcceptance;
  tracker: Tracker;
};

/** The calls another project may make of the published functions whose arguments the lint rules would rather have in one object: each argument in its place, and the later ones left out. */
export type PublishedCalls = {
  acceptanceSourceOfThisPullRequest: (...given: [body: string, cwd?: string, given?: { author?: string }]) => AcceptanceSource;
  document: (...given: [editionFacts: object, summary?: { text: string } | null, options?: { lateAt?: string }]) => string;
  main: (...given: [argv?: string[], seams?: { out?: (line: string) => void }]) => number;
};
