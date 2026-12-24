// @ts-check
/**
 * This file imports only `project-config.ts`: it must never import `scripts/repo-identity.mjs`, which would break the tool's
 * imports-nothing-outside-itself rule (ADR 0040, decision 4). The tool serves the project's repository only, so the product's
 * repository and URL constants belong elsewhere.
 */
import { homeProjectDeclaration } from "./project-config.ts";

/**
 * The first code repository of `.agent-org/project.json`, the same value `scripts/repo-identity.mjs` reads, so the two agree by construction.
 * Read at import: a missing or malformed declaration refuses here, naming the field, and is never answered with a11ign's repository.
 */
export const REPO = homeProjectDeclaration().repo;
