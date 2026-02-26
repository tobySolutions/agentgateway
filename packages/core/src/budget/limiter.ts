/**
 * Token bucket rate limiter.
 *
 * Allows bursts up to the bucket capacity, refilling tokens at a steady rate.
 * Each request consumes one token. When the bucket is empty, requests are rejected.
 */
export class RateLimiter {
  private capacity: number;
  private tokens: number;
  private refillRate: number; // tokens per millisecond
  private lastRefill: number;
  private intervalMs: number;

  /**
   * @param maxTokens   Maximum number of requests allowed in the interval
   * @param intervalMs  The time window in milliseconds
   */
  constructor(maxTokens: number, intervalMs: number) {
    this.capacity = maxTokens;
    this.tokens = maxTokens;
    this.intervalMs = intervalMs;
    this.refillRate = maxTokens / intervalMs;
    this.lastRefill = Date.now();
  }

  /**
   * Try to consume one token. Returns true if the request is allowed.
   */
  tryConsume(count: number = 1): boolean {
    this.refill();

    if (this.tokens >= count) {
      this.tokens -= count;
      return true;
    }

    return false;
  }

  /**
   * Check if a request would be allowed without consuming a token.
   */
  canConsume(count: number = 1): boolean {
    this.refill();
    return this.tokens >= count;
  }

  /**
   * Get the number of milliseconds until the next token is available.
   */
  getRetryAfter(): number {
    this.refill();

    if (this.tokens >= 1) {
      return 0;
    }

    // Time until one token is refilled
    const tokensNeeded = 1 - this.tokens;
    return Math.ceil(tokensNeeded / this.refillRate);
  }

  /**
   * Get current number of available tokens.
   */
  getAvailableTokens(): number {
    this.refill();
    return Math.floor(this.tokens);
  }

  /**
   * Get the capacity (maximum tokens).
   */
  getCapacity(): number {
    return this.capacity;
  }

  /**
   * Reset the limiter to full capacity.
   */
  reset(): void {
    this.tokens = this.capacity;
    this.lastRefill = Date.now();
  }

  /**
   * Update the rate limit parameters.
   */
  updateLimit(maxTokens: number, intervalMs: number): void {
    this.refill(); // Apply any pending refill first
    this.capacity = maxTokens;
    this.intervalMs = intervalMs;
    this.refillRate = maxTokens / intervalMs;
    // Cap current tokens to new capacity
    if (this.tokens > this.capacity) {
      this.tokens = this.capacity;
    }
  }

  /**
   * Refill tokens based on elapsed time.
   */
  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefill;

    if (elapsed <= 0) return;

    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillRate);
    this.lastRefill = now;
  }
}
