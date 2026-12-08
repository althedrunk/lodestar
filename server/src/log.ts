// Plain timestamped lines, which `docker logs` shows as they are.

const stamp = () => new Date().toISOString().replace("T", " ").slice(0, 19);

export const log = {
  info: (...args: unknown[]) => console.log(stamp(), ...args),
  warn: (...args: unknown[]) => console.warn(stamp(), "WARN", ...args),
  error: (...args: unknown[]) => console.error(stamp(), "ERROR", ...args),
};

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
