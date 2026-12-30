/**
 * The fixtures `repeating-step.test.ts` shares with the test files of the modules split out of its subject.
 */


export const TWO_STEPS_MERGED = [{ step: 1, of: 4, prs: [] }, { step: 2, of: 4, prs: [] }];
export const passWords = (pass: number): string => `pass ${pass} of step 3 (repeats): the loop keeps fixing and measuring`;
