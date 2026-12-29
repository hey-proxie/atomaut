/** The ready rows each cause of a missing-Status refusal accounts for, and why the discriminating read failed. */
export type MissingStatusCauses = {
    offBoard: number[]; boardedButNotEnumerated: number[]; boardedWithoutStatus: number[];
    undecided: number[]; undecidedReason: string | null;
};
