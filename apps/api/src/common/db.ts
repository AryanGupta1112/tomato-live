export function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; meta?: { code?: string } };
  return e?.meta?.code || e?.code;
}

export function isDeadlock(err: unknown) {
  const code = pgCode(err);
  const message = String((err as Error)?.message ?? "");
  return code === "40P01" || code === "40001" || message.toLowerCase().includes("deadlock");
}

export async function withRetry<T>(fn: () => Promise<T>, attempts = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (!isDeadlock(err) || i === attempts - 1) throw err;
      await new Promise((r) => setTimeout(r, 25 * (i + 1)));
    }
  }
  throw last;
}
