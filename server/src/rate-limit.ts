import type { RequestHandler } from "express";

interface WindowEntry {
  count: number;
  resetAt: number;
}

export function createRateLimiter(maxRequests: number, windowMs: number): RequestHandler {
  const clients = new Map<string, WindowEntry>();
  const maxEntries = 10_000;
  let requestsSinceCleanup = 0;

  return (req, res, next) => {
    const now = Date.now();
    // Forwarded IP headers are caller-controlled unless the proxy chain is
    // explicitly verified. Use the direct peer so they cannot mint buckets.
    const key = req.socket.remoteAddress ?? "unknown";
    let entry = clients.get(key);

    if (!entry || entry.resetAt <= now) {
      if (!entry && clients.size >= maxEntries) {
        for (const [clientKey, clientEntry] of clients) {
          if (clientEntry.resetAt <= now) clients.delete(clientKey);
        }
        if (clients.size >= maxEntries) {
          const oldestKey = clients.keys().next().value;
          if (oldestKey !== undefined) clients.delete(oldestKey);
        }
      }
      entry = { count: 0, resetAt: now + windowMs };
      clients.set(key, entry);
    }

    entry.count += 1;
    requestsSinceCleanup += 1;
    if (requestsSinceCleanup >= 256) {
      for (const [clientKey, clientEntry] of clients) {
        if (clientEntry.resetAt <= now) clients.delete(clientKey);
      }
      requestsSinceCleanup = 0;
    }

    const remaining = Math.max(0, maxRequests - entry.count);
    res.setHeader("RateLimit-Limit", maxRequests);
    res.setHeader("RateLimit-Remaining", remaining);
    res.setHeader("RateLimit-Reset", Math.ceil(entry.resetAt / 1000));

    if (entry.count > maxRequests) {
      res.setHeader("Retry-After", Math.max(1, Math.ceil((entry.resetAt - now) / 1000)));
      res.status(429).json({
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: "Too many requests. Please try again later.",
        },
      });
      return;
    }

    next();
  };
}
