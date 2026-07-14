import { connection } from "../config/redis";
import { env } from "../config/env";

const WINDOW_SECONDS = 60;

/**
 * Fixed-window rate limiter keyed by accountId, backed by Redis so it holds
 * across every horizontally-scaled worker process. A batch either fits
 * entirely within the account's remaining budget for the current window or
 * it doesn't get consumed at all (no partial consumption of a batch).
 */
class RateLimiterService {
  constructor(private readonly limitPerMinute: number = env.RATE_LIMIT_PER_MINUTE) {}

  async consume(accountId: string, tokens: number): Promise<boolean> {
    const windowKey = `ratelimit:${accountId}:${Math.floor(Date.now() / 1000 / WINDOW_SECONDS)}`;

    const current = await connection.incrby(windowKey, tokens);
    if (current === tokens) {
      // first write in this window: set expiry so the key self-cleans
      await connection.expire(windowKey, WINDOW_SECONDS + 5);
    }

    if (current > this.limitPerMinute) {
      await connection.decrby(windowKey, tokens);
      return false;
    }

    return true;
  }
}

export const rateLimiter = new RateLimiterService();
