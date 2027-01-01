/** A figure of `units` as it is printed: whole, with thousands marked. */
export const whole = (units: number): string => (Math.round(units) || 0).toLocaleString("en-US");
