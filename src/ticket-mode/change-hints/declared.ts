// @ts-check
/** module: the code repositories the project declares, for telling whose checkout a clone is (HEY-287). */
import type { DeclaredRepository } from "../../project/declared-clone.types.ts";
import { reviewerGate } from "../reviewer-port/reviewer-port.ts";

/** The project's declared code repositories, or none on a board that has not loaded the gate or cannot: its clones are then told apart by their remotes. */
export function declaredRepositories(): readonly DeclaredRepository[] {
  try {
    return reviewerGate().config.homeProjectDeclaration().code;
  } catch {
    return [];
  }
}
