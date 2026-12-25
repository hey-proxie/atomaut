import type { OrgSidePullRequest, OrgSideVerdict, ShadowAcceptance } from "../specs/acceptance-commands.ts";
import type { AcceptanceSource } from "../specs/acceptance-file.ts";
import type { CodeRepository, HomeProject, HomeWhere, ProjectDeclaration, Tracker } from "../project/project-config.ts";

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
