/** The shape of the package manifest the connector patterns are read from. */
export type Manifest = { agentOrg: { tooling: { mcpServers: string[]; connectors: string[] } } };
