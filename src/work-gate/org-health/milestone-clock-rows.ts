/**
 * The primary milestone's rows as the clock counts them: an open row's state and whom it is owed to, and the adopter-facing rule that decides which rows count.
 */
import { toolRepositoryIn } from "../../project/project-config.ts";
import { regionCovers, splitRegionEntry } from "../../region-paths/region-entries.ts";
import { productRegionsOf, rowKind } from "../causes/rows-offer.ts";
import type { AdopterFacingDeclaration, AdopterRowDeclaration, AdopterRowKind, OrgEntryDeclaration } from "./milestone-clock-rows.types.ts";

/**
 * #4378: WHETHER THE PROJECT HAS SAID WHICH OF ITS REPOSITORIES REACH AN ADOPTER. The primary-milestone rule below is dormant until a `dora` entry names `adopterFacing` (either value): a project that has
 * declared nothing is read exactly as before, because without the key #3820's `rowKind` is the only fact and it calls a docs-only Region org, which would take a real row out of the count.
 * @param declaration the project's declaration, with its `dora` entries
 * @param declaration.dora the repositories the project releases, with their paths
 */
export const isAdopterFacingDeclared = (declaration: AdopterFacingDeclaration): boolean => declaration.dora.some((entry) => entry.adopterFacing !== undefined);

/**
 * #4378: IS THIS ROW ADOPTER-FACING -- #3820's `rowKind`, said back as `adopter` or `org` with the entry that made it org. `unreadable` is
 * `rowKind`'s own word for a Region it found no entries in: such a row is `org` here and the CALLER decides what that means (`row-file` refuses it, the clock counts it unknown). WHICH repositories are
 * adopter-facing is decided in ONE place, `productRegionsOf`, which the #3820 product share reads too (#4399), so the two cannot disagree.
 * a11ign/a11ign#4084: ONE entry under an `adopterDocs` prefix of an adopter-facing repository makes the row `adopter` as well. The prefixes go through the SAME `productRegionsOf` (as that repository's
 * paths), so a repository the share leaves out (the tool's, one declared `adopterFacing: false`) contributes none here either. THIS IS THE ONLY READER OF `adopterDocs`: the releasable-change
 * decision and the share (`productRegionsOf` over `releasablePaths`) never see it, by `ceo`'s ruling.
 * @param entries what `declaredRegionFiles` read
 * @param declaration the project's declaration: its code and `dora` entries
 * @param declaration.code the code repositories the project declares, each with its key
 * @param declaration.dora the repositories the project releases, with their paths
 */
export function adopterRowKind(entries: string[] | null, declaration: AdopterRowDeclaration): AdopterRowKind {
  const { kind, unreadable } = rowKind(entries, productRegionsOf(declaration));
  if (kind === "product") return { kind: "adopter", unreadable, because: null };
  if (unreadable) return { kind: "org", unreadable, because: "its Region names no path, so it cannot be read as adopter-facing" };
  const adopterDocumentRegions = productRegionsOf({ code: declaration.code, dora: declaration.dora.map((entry) => ({ ...entry, releasablePaths: entry.adopterDocs ?? [] })) });
  if (rowKind(entries, adopterDocumentRegions).kind === "product") return { kind: "adopter", unreadable, because: null };
  const reasons = (entries ?? []).map((entry) => orgEntryReason(entry, declaration));
  return { kind: "org", unreadable, because: reasons.find((reason) => reason.includes("adopterFacing: false")) ?? reasons[0] };
}

/**
 * #4378: WHY A REGION ENTRY IS NOT ADOPTER-FACING, in the words a filer can act on: the entry, and either the `adopterFacing: false` repository it lies under, the tool itself, or the plain absence of
 * a releasable path. The `adopterFacing: false` reading wins over the others because it is the one #3820's `rowKind` alone would have called product.
 * @param entry the Region entry
 * @param declaration the project's declaration: its code and `dora` entries
 * @param declaration.code the code repositories the project declares, each with its key
 * @param declaration.dora the repositories the project releases, with their paths
 */
function orgEntryReason(entry: string, declaration: OrgEntryDeclaration): string {
  const { key, path } = splitRegionEntry(entry);
  const repository = declaration.code.find((code) => code.key === key)?.repo;
  const dora = declaration.dora.find((candidate) => candidate.repo === repository);
  if (dora?.adopterFacing === false && dora.releasablePaths.some((releasable) => regionCovers(releasable, path))) {
    return `\`${entry}\` lies under a releasable path of ${repository}, which is declared \`adopterFacing: false\` in the project declaration`;
  }
  if (repository === toolRepositoryIn(declaration.code)) return `\`${entry}\` is in ${repository}, the tool itself, which is released but is not what the project ships`;
  return `\`${entry}\` lies under no releasable path of an adopter-facing repository`;
}
