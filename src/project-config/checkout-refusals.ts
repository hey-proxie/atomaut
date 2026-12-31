// @ts-check
/** The words a checkout resolution is refused with, each naming what was looked for and where. PURE: `../project/project-config.ts` looks, and hands in what it found. */
import type { UnresolvedCheckout } from "./checkout-refusals.types.ts";
import { ProjectDeclarationRefusalError } from "./declaration-field-reads.ts";
import { HOST_ENV, PROJECT_DECLARATION_PATH } from "./declaration-parsing.ts";

/**
 * No layout answered: the variable is unset or empty, and neither `beside` nor the repository holds a declaration.
 * @param resolution what was looked at
 * @param resolution.host the variable's value
 * @param resolution.beside the checkout the layout would have guessed
 * @param resolution.cwd the directory the command is run in
 * @param resolution.named the host declaration that names this repository as a clone, when one does
 */
export function unresolvedCheckoutRefusal({ host, beside, cwd, named }: UnresolvedCheckout): ProjectDeclarationRefusalError {
  return new ProjectDeclarationRefusalError({ field: HOST_ENV, reason: `it is ${host === undefined ? "unset" : "empty"}, and the checkout it would have guessed, \`${beside}\`, holds no \`${PROJECT_DECLARATION_PATH}\``
    + ` (the tool is not inside a project, and \`${cwd}\` is not inside a repository that holds one).`
    + " Set it in the unit (`Environment=ATOMAUT_HOST=<checkout>/.agent-org/host.json`, which `host:install` writes), or in the shell that runs the tool"
    + (named === null ? "" : ` (this repository is a clone that the host declaration \`${named}\` names in its \`clones\`, so set \`${HOST_ENV}=${named}\`)`), source: "the tool's checkout resolution" });
}

/**
 * An installed tool, run where no declaration is.
 * @param cwd the directory the command is run in
 * @param top the root of the git repository it is in, or `null`
 */
export function undeclaredInstalledRefusal(cwd: string, top: string | null): ProjectDeclarationRefusalError {
  const where = top === null ? `\`${cwd}\`, which is not inside a git repository` : `\`${top}\`, the git repository \`${cwd}\` is in`;
  return new ProjectDeclarationRefusalError({ field: PROJECT_DECLARATION_PATH, reason: `the tool is installed, so the project is the repository it is run in, and ${where}, holds no \`${PROJECT_DECLARATION_PATH}\``
    + " (declare the project there, or set `ATOMAUT_HOST` to a host file whose primary is the project)", source: "the tool's checkout resolution" });
}
