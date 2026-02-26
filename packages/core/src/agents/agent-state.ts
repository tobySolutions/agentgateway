import { TokenUsage } from "../proxy/providers/base.js";

export type AgentStatus = "active" | "paused" | "error" | "idle";

export interface AgentState {
  /** Agent identifier */
  agentId: string;

  /** Current operational status */
  status: AgentStatus;

  /** Total accumulated cost in dollars */
  totalCost: number;

  /** Cost accumulated in the current hour */
  costThisHour: number;

  /** Cost accumulated today */
  costToday: number;

  /** Total number of API calls made */
  callCount: number;

  /** Number of calls in the current hour */
  callsThisHour: number;

  /** Number of errors encountered */
  errorCount: number;

  /** Number of errors in the current hour */
  errorsThisHour: number;

  /** Total input tokens consumed */
  totalInputTokens: number;

  /** Total output tokens consumed */
  totalOutputTokens: number;

  /** ISO timestamp of the last API call */
  lastCallAt: string | null;

  /** ISO timestamp of when the agent was created/registered */
  registeredAt: string;

  /** Reason the agent was paused (if paused) */
  pauseReason: string | null;

  /** Timestamp of the current hour window start */
  hourWindowStart: number;

  /** Timestamp of the current day window start */
  dayWindowStart: number;
}

export function createAgentState(agentId: string): AgentState {
  const now = Date.now();
  return {
    agentId,
    status: "idle",
    totalCost: 0,
    costThisHour: 0,
    costToday: 0,
    callCount: 0,
    callsThisHour: 0,
    errorCount: 0,
    errorsThisHour: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    lastCallAt: null,
    registeredAt: new Date().toISOString(),
    pauseReason: null,
    hourWindowStart: now,
    dayWindowStart: getStartOfDay(now),
  };
}

/**
 * Roll over time windows if they have expired.
 * Call this before reading costThisHour / costToday / callsThisHour.
 */
export function rolloverWindows(state: AgentState): void {
  const now = Date.now();

  // Roll over hourly window
  if (now - state.hourWindowStart >= 3_600_000) {
    state.costThisHour = 0;
    state.callsThisHour = 0;
    state.errorsThisHour = 0;
    state.hourWindowStart = now;
  }

  // Roll over daily window
  const startOfToday = getStartOfDay(now);
  if (startOfToday > state.dayWindowStart) {
    state.costToday = 0;
    state.dayWindowStart = startOfToday;
  }
}

export function recordCall(state: AgentState, cost: number, tokens: TokenUsage): void {
  rolloverWindows(state);

  state.status = "active";
  state.totalCost += cost;
  state.costThisHour += cost;
  state.costToday += cost;
  state.callCount += 1;
  state.callsThisHour += 1;
  state.totalInputTokens += tokens.inputTokens;
  state.totalOutputTokens += tokens.outputTokens;
  state.lastCallAt = new Date().toISOString();
}

export function recordError(state: AgentState): void {
  rolloverWindows(state);

  state.errorCount += 1;
  state.errorsThisHour += 1;
}

export function pauseAgent(state: AgentState, reason: string): void {
  state.status = "paused";
  state.pauseReason = reason;
}

export function resumeAgent(state: AgentState): void {
  state.status = "active";
  state.pauseReason = null;
}

function getStartOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function getErrorRate(state: AgentState): number {
  rolloverWindows(state);
  if (state.callsThisHour === 0) return 0;
  return state.errorsThisHour / state.callsThisHour;
}

export function getAverageCostPerCall(state: AgentState): number {
  if (state.callCount === 0) return 0;
  return state.totalCost / state.callCount;
}
