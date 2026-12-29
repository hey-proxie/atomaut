import { homeProjectDeclaration } from "../project/project-config.ts";

/**
 * The board is the organization's Project, not a user's: a user-level Project stays behind when a repository moves.
 * The owner is read from the project declaration, not from the repository's name, which matches it only by accident.
 */
export const PROJECT_OWNER = homeProjectDeclaration().boardOwner;
/**
 * Change it together with `PROJECT_OWNER`: one changed alone reads as an empty board rather than a refused one.
 */
export const PROJECT_NUMBER = homeProjectDeclaration().boardNumber;
