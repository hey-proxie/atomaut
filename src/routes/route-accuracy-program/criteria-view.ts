/** The routing criteria as this reading needs them: the sizes of each score level's examples, and the rows the examples name. PURE. */
import type { Criteria, CriteriaData, CriteriaExample, ExampleSize } from "../route-accuracy.types.ts";

const SIZE_TEXT = /^(\d+) files?, \+(\d+) -(\d+)$/;
const ROW_NAME = /^a11ign#(\d+)$/;

/**
 * THE CRITERIA'S VIEW from `engineer-route.ts`'s data: each score level's examples as sizes (`"11 files, +404 -31"` is 11 files and 435 lines; an example whose merge text is not a size, such as a row that
 * had no diff of its own, has none), and the a11ign rows every example names. `others` are the options of the three other questions, whose examples were sent in the same request.
 * Those rows are held out of the reading: the provider was shown their answers with the examples, so their decisions prove nothing.
 * @param data the criteria's data from `engineer-route.ts`
 * @param data.score each score level's examples
 * @param data.others the options of the three other questions
 */
export function criteriaOf({ score, others }: CriteriaData): Criteria {
  const sizeOf = ({ merged }: CriteriaExample): ExampleSize[] => {
    const [, files, added, removed] = SIZE_TEXT.exec(merged) ?? [];
    return files === undefined ? [] : [{ files: Number(files), lines: Number(added) + Number(removed) }];
  };
  const named = [...score, ...others].flatMap((holder) => holder.examples.map(({ row }) => ROW_NAME.exec(row)?.[1])).filter((n): n is string => n !== undefined);
  return { scoreExamples: score.map((level) => level.examples.flatMap(sizeOf)), exampleRows: new Set(named.map(Number)) };
}
