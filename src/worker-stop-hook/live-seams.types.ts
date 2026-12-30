import type { loadSeamModules } from "./live-seams.ts";

/** The Region's loaded seam modules, as {@link loadSeamModules} returns them. */
export type SeamModules = Awaited<ReturnType<typeof loadSeamModules>>;

/** The code the live project declaration gives each repository. */
export type ProjectCode = ReturnType<SeamModules["homeProjectDeclaration"]>["code"];
