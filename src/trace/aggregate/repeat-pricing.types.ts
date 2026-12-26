/** The dollars, tokens, and priced and unpriced turns of a set of turns, with whether the dollars are a floor. */
export type Priced = { dollars: number; tokens: number; floor: boolean; priced: number; unpriced: number; };

/** One part of a cause's repeats: how many repeats it has, and the turns that price them. */
export type Part = { count: number; priced: Priced; };

/** What `claimAndPrice` reads: the turns another class has claimed, the part to price, and the sum to add to. */
export type ClaimAndPriceOptions = { claimed: Set<string>; part: "whole" | "input"; sum: Priced; };

/** A class's id, label and repeat count, before its dollars are known. */
export type ClassHead = { id: string; label: string; count: number; };
