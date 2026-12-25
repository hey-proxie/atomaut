/** The dashboard file as it is written: its panels, each with its title and the queries it runs */
export type DashboardFile = { panels: { title: string; targets: { expr: string }[] }[] };
