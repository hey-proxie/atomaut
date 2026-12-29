/**
 * What the DORA reading tests narrow a reading with: a channel block that holds numbers, and the repositories that publish to npm.
 */
import assert from "node:assert/strict";

import type { NpmRepository } from "../dora/github-readers.types.ts";
import type { PromotionBlock, QualifiedBlock, Repository, UndefinedBlock } from "../dora/index.types.ts";

const hasNumbers = <Block extends PromotionBlock | QualifiedBlock>(block: Block | UndefinedBlock): block is Block => Object.keys(block).length > 1;

/**
 * The block, asserted to hold numbers: neither unread nor `undefined`.
 * @param block a channel block of a reading
 */
export function numbersOf<Block extends PromotionBlock | QualifiedBlock>(block: Block | UndefinedBlock | null): Block {
  assert.ok(block !== null && hasNumbers(block), "the channel block holds numbers");
  return block;
}

export const isNpmPublished = (repository: Repository): repository is NpmRepository => repository.release.kind === "npm";
