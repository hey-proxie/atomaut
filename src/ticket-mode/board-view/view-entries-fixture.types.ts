/** The fields a fixture ticket is built from: its status and its order, its priority, its project and its title. */
export type TicketFixture = Readonly<{ status: string; statusOrder: number; priority: number; project: string | null; title?: string }>;
