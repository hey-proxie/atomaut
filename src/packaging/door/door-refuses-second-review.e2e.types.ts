/** One case of the table that checks the door and `refusalLifted` give the same answer: a review's state, and the checks failing then and now. */
export interface RefusalLiftCase { name: string; state: string; failingThen: string[]; failingNow: string[] }
