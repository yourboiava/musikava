/**
 * The server's log lines of the last 24 hours, kept in memory for Settings > Advanced > Export logs.
 * Fastify writes every line here; it still goes to stdout (docker logs) as before.
 */
const KEEP_MS = 24 * 60 * 60_000;
/** A ceiling, so a log storm can't eat the memory: the oldest go first. */
const MAX_LINES = 5000;

let kept: { at: number; line: string }[] = [];

export function keepLog(line: string, now = Date.now()): void {
  kept.push({ at: now, line: line.trimEnd() });
  if (kept.length > MAX_LINES) kept = kept.slice(-MAX_LINES);
}

/** The lines of the last 24 hours, oldest first (each one pino's JSON). */
export function recentLogs(now = Date.now()): string[] {
  kept = kept.filter((l) => now - l.at < KEEP_MS);
  return kept.map((l) => l.line);
}

/** Fastify's `logger.stream`: stdout, and the buffer above. */
export const logStream = {
  write(line: string): void {
    process.stdout.write(line);
    keepLog(line);
  },
};
