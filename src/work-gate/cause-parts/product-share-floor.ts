/**
 * The product share of engineer starts (#3820, #3929, #4399): the floor the offer holds the engineer pool to, the starts memory it is read from, and the line the gate
 * prints when the shelf is empty. `rows-offer.ts` orders the rows and re-exports these names.
 */
import { toolRepositoryIn } from "../../project/project-config.ts";
import { regionCovers, splitRegionEntry } from "../../region-paths/region-entries.ts";
import type { ProductDeclaration, RegionPaths, RowKind } from "./product-share-floor.types.ts";

/**
 * The `{ key, paths }` a Region entry is judged against: each `dora` repository but the tool's and those declared `adopterFacing: false`, under the key `code` gives it.
 * The tool's is the one `code` declares under its key: releasable, and not product (atomaut is the org's, not the thing the org ships). Where `code` declares none, no repository is left out for it.
 * THE ONE PLACE `adopterFacing` IS READ FOR THE SHARE (#4399, `ceo` on #4378): a repository whose releasable change reaches no outside adopter contributes no product path, so a row whose every Region
 * entry sits under one reads `org`, while ONE entry under an adopter-facing repository keeps it `product` (`rowKind` reads `some`). An entry that omits the key is adopter-facing, as before.
 * A `dora` repository `code` does not declare has no key a Region entry could carry, so it is left out rather than guessed.
 */
export function productRegionsOf({ code, dora }: ProductDeclaration): RegionPaths[] {
  const toolRepository = toolRepositoryIn(code);
  return dora.filter((entry) => entry.repo !== toolRepository && entry.adopterFacing !== false).flatMap((entry) => {
    const key = code.find((repository) => repository.repo === entry.repo)?.key;
    return key === undefined ? [] : { key, paths: entry.releasablePaths };
  });
}

/**
 * `product` when ONE Region entry lies under a releasable path of the repository its key names, else `org`. `unreadable` is a Region the
 * parser found no entries in (`null`: no section; `[]`: a section naming no path), which counts as `org` and is SAID, never guessed.
 * A label cannot say what a product row is, so the row's own Region decides, and a row that names no files cannot claim to be product.
 * @param entries what `declaredRegionFiles` read
 * @param regions the releasable paths per repository key, from `productRegionsOf`
 */
export function rowKind(entries: string[] | null, regions: RegionPaths[]): RowKind {
  if (entries === null || entries.length === 0) return { kind: "org", unreadable: true };
  const product = entries.some((entry) => {
    const { key, path } = splitRegionEntry(entry);
    return regions.some((region) => region.key === key && region.paths.some((releasable) => regionCovers(releasable, path)));
  });
  return { kind: product ? "product" : "org", unreadable: false };
}
