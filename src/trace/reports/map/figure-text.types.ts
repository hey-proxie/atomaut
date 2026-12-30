/** The totals of one loop over every row, with how many of its times were priced. */
export type LoopFigures = { count: number; priced: number; dollars: number; floor: boolean };

/** The options of the dollar figure: whether it is a floor. */
export type MoneyOptions = { floor?: boolean };
