/** A service the local exposure asks on loopback: the instance, or the page. */
export type Service = "instance" | "ui";

/** A service and the port it is asked on. */
export type ServicePort = { service: Service; port: number };
