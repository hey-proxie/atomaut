export function recording(answer: unknown | Error | ((args: string[]) => unknown)) {
  const asked: string[][] = [];
  const run = (args: string[]): string => {
    asked.push(args);
    const given = typeof answer === "function" ? (answer as (args: string[]) => unknown)(args) : answer;
    if (given instanceof Error) throw given;
    return typeof given === "string" ? given : JSON.stringify(given);
  };
  return { run, asked };
}
