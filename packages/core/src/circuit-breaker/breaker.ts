/**
 * Circuit breaker state machine.
 *
 * States:
 *   CLOSED    - Normal operation. Requests pass through. Failures are counted.
 *   OPEN      - Circuit tripped. All requests are rejected immediately.
 *   HALF_OPEN - Testing recovery. A limited number of requests are allowed through.
 *
 * Transitions:
 *   CLOSED -> OPEN        : When failure count exceeds threshold in the sliding window.
 *   OPEN -> HALF_OPEN     : After the reset timeout expires.
 *   HALF_OPEN -> CLOSED   : When enough consecutive successes occur in half-open state.
 *   HALF_OPEN -> OPEN     : When a failure occurs in half-open state.
 */

export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

interface SlidingWindowEntry {
  timestamp: number;
  success: boolean;
}

export class CircuitBreaker {
  private state: CircuitState = "CLOSED";
  private errorThreshold: number;
  private resetTimeout: number;
  private halfOpenMaxRequests: number;

  /** Sliding window of recent results (last 60 seconds) */
  private window: SlidingWindowEntry[] = [];
  private windowDuration: number = 60_000;

  /** When the circuit was tripped open */
  private openedAt: number = 0;

  /** Number of requests allowed through in HALF_OPEN state */
  private halfOpenRequests: number = 0;

  /** Consecutive successes in HALF_OPEN state */
  private halfOpenSuccesses: number = 0;

  /** Total counts for monitoring */
  private totalRequests: number = 0;
  private totalFailures: number = 0;
  private totalTrips: number = 0;

  /**
   * @param errorThreshold      Number of errors in the sliding window before opening circuit
   * @param resetTimeout        Milliseconds to wait before transitioning from OPEN to HALF_OPEN
   * @param halfOpenMaxRequests  Number of successful requests needed in HALF_OPEN to close circuit
   */
  constructor(
    errorThreshold: number = 5,
    resetTimeout: number = 30_000,
    halfOpenMaxRequests: number = 3,
  ) {
    this.errorThreshold = errorThreshold;
    this.resetTimeout = resetTimeout;
    this.halfOpenMaxRequests = halfOpenMaxRequests;
  }

  /**
   * Check if a request should be allowed through.
   */
  allowRequest(): boolean {
    this.pruneWindow();

    switch (this.state) {
      case "CLOSED":
        return true;

      case "OPEN": {
        // Check if reset timeout has elapsed
        const elapsed = Date.now() - this.openedAt;
        if (elapsed >= this.resetTimeout) {
          this.transitionTo("HALF_OPEN");
          this.halfOpenRequests = 0;
          this.halfOpenSuccesses = 0;
          return true;
        }
        return false;
      }

      case "HALF_OPEN":
        // Allow limited requests through
        if (this.halfOpenRequests < this.halfOpenMaxRequests) {
          this.halfOpenRequests++;
          return true;
        }
        return false;

      default:
        return false;
    }
  }

  /**
   * Record a successful request.
   */
  recordSuccess(): void {
    this.totalRequests++;
    this.window.push({ timestamp: Date.now(), success: true });

    if (this.state === "HALF_OPEN") {
      this.halfOpenSuccesses++;
      if (this.halfOpenSuccesses >= this.halfOpenMaxRequests) {
        // Enough successes; close the circuit
        this.transitionTo("CLOSED");
      }
    }
  }

  /**
   * Record a failed request.
   */
  recordFailure(): void {
    this.totalRequests++;
    this.totalFailures++;
    this.window.push({ timestamp: Date.now(), success: false });

    switch (this.state) {
      case "CLOSED": {
        this.pruneWindow();
        const failures = this.countFailures();
        if (failures >= this.errorThreshold) {
          this.transitionTo("OPEN");
        }
        break;
      }

      case "HALF_OPEN":
        // Any failure in half-open state reopens the circuit
        this.transitionTo("OPEN");
        break;

      case "OPEN":
        // Already open, nothing to do
        break;
    }
  }

  /**
   * Get the current circuit state.
   */
  getState(): CircuitState {
    // Check for automatic OPEN -> HALF_OPEN transition
    if (this.state === "OPEN") {
      const elapsed = Date.now() - this.openedAt;
      if (elapsed >= this.resetTimeout) {
        this.transitionTo("HALF_OPEN");
        this.halfOpenRequests = 0;
        this.halfOpenSuccesses = 0;
      }
    }
    return this.state;
  }

  /**
   * Get monitoring statistics.
   */
  getStats(): {
    state: CircuitState;
    totalRequests: number;
    totalFailures: number;
    totalTrips: number;
    windowFailures: number;
    windowSize: number;
  } {
    this.pruneWindow();
    return {
      state: this.getState(),
      totalRequests: this.totalRequests,
      totalFailures: this.totalFailures,
      totalTrips: this.totalTrips,
      windowFailures: this.countFailures(),
      windowSize: this.window.length,
    };
  }

  /**
   * Force reset the circuit breaker to CLOSED state.
   */
  reset(): void {
    this.state = "CLOSED";
    this.window = [];
    this.halfOpenRequests = 0;
    this.halfOpenSuccesses = 0;
    this.openedAt = 0;
  }

  /**
   * Update configuration parameters.
   */
  configure(params: {
    errorThreshold?: number;
    resetTimeout?: number;
    halfOpenMaxRequests?: number;
    windowDuration?: number;
  }): void {
    if (params.errorThreshold !== undefined) this.errorThreshold = params.errorThreshold;
    if (params.resetTimeout !== undefined) this.resetTimeout = params.resetTimeout;
    if (params.halfOpenMaxRequests !== undefined)
      this.halfOpenMaxRequests = params.halfOpenMaxRequests;
    if (params.windowDuration !== undefined) this.windowDuration = params.windowDuration;
  }

  private transitionTo(newState: CircuitState): void {
    const oldState = this.state;
    this.state = newState;

    if (newState === "OPEN") {
      this.openedAt = Date.now();
      this.totalTrips++;
    }

    if (newState === "HALF_OPEN") {
      this.halfOpenRequests = 0;
      this.halfOpenSuccesses = 0;
    }
  }

  private pruneWindow(): void {
    const cutoff = Date.now() - this.windowDuration;
    this.window = this.window.filter((e) => e.timestamp >= cutoff);
  }

  private countFailures(): number {
    return this.window.filter((e) => !e.success).length;
  }
}
