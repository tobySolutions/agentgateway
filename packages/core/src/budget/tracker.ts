import { EventEmitter } from "node:events";

export interface BudgetConfig {
  maxCostPerHour: number;
  maxCostPerDay?: number;
  maxCostTotal?: number;
}

interface AgentUsageRecord {
  /** Costs recorded in the current hour window */
  hourlyCosts: { timestamp: number; amount: number }[];
  /** Costs recorded in the current day window */
  dailyCosts: { timestamp: number; amount: number }[];
  /** Total accumulated cost */
  totalCost: number;
  /** Start of the current hour window */
  hourWindowStart: number;
  /** Start of the current day window */
  dayWindowStart: number;
}

export class BudgetTracker extends EventEmitter {
  private usage: Map<string, AgentUsageRecord> = new Map();

  /**
   * Record a cost for an agent and check against budget limits.
   * Emits 'budgetExceeded' if any limit is breached.
   */
  recordUsage(agentId: string, cost: number, budget: BudgetConfig): void {
    const record = this.getOrCreateRecord(agentId);
    const now = Date.now();

    // Roll over windows
    this.rolloverWindows(record, now);

    // Add to all tracking windows
    record.hourlyCosts.push({ timestamp: now, amount: cost });
    record.dailyCosts.push({ timestamp: now, amount: cost });
    record.totalCost += cost;

    // Check hourly budget
    const hourlyCost = this.sumCosts(record.hourlyCosts);
    if (hourlyCost >= budget.maxCostPerHour) {
      this.emit(
        "budgetExceeded",
        agentId,
        `Hourly budget exceeded: $${hourlyCost.toFixed(4)} >= $${budget.maxCostPerHour.toFixed(2)}/hr`,
      );
      return;
    }

    // Check daily budget
    if (budget.maxCostPerDay !== undefined) {
      const dailyCost = this.sumCosts(record.dailyCosts);
      if (dailyCost >= budget.maxCostPerDay) {
        this.emit(
          "budgetExceeded",
          agentId,
          `Daily budget exceeded: $${dailyCost.toFixed(4)} >= $${budget.maxCostPerDay.toFixed(2)}/day`,
        );
        return;
      }
    }

    // Check total budget
    if (budget.maxCostTotal !== undefined) {
      if (record.totalCost >= budget.maxCostTotal) {
        this.emit(
          "budgetExceeded",
          agentId,
          `Total budget exceeded: $${record.totalCost.toFixed(4)} >= $${budget.maxCostTotal.toFixed(2)}`,
        );
        return;
      }
    }
  }

  /**
   * Get the current usage summary for an agent.
   */
  getAgentUsage(agentId: string): {
    costThisHour: number;
    costToday: number;
    totalCost: number;
  } {
    const record = this.usage.get(agentId);
    if (!record) {
      return { costThisHour: 0, costToday: 0, totalCost: 0 };
    }

    this.rolloverWindows(record, Date.now());

    return {
      costThisHour: this.sumCosts(record.hourlyCosts),
      costToday: this.sumCosts(record.dailyCosts),
      totalCost: record.totalCost,
    };
  }

  /**
   * Get total cost across all agents.
   */
  getTotalCost(): number {
    let total = 0;
    for (const record of this.usage.values()) {
      total += record.totalCost;
    }
    return total;
  }

  /**
   * Reset usage tracking for an agent.
   */
  resetAgent(agentId: string): void {
    this.usage.delete(agentId);
  }

  /**
   * Reset all usage tracking.
   */
  resetAll(): void {
    this.usage.clear();
  }

  private getOrCreateRecord(agentId: string): AgentUsageRecord {
    let record = this.usage.get(agentId);
    if (!record) {
      const now = Date.now();
      record = {
        hourlyCosts: [],
        dailyCosts: [],
        totalCost: 0,
        hourWindowStart: now,
        dayWindowStart: this.getStartOfDay(now),
      };
      this.usage.set(agentId, record);
    }
    return record;
  }

  private rolloverWindows(record: AgentUsageRecord, now: number): void {
    // Prune entries older than 1 hour from the hourly window
    const oneHourAgo = now - 3_600_000;
    record.hourlyCosts = record.hourlyCosts.filter((c) => c.timestamp >= oneHourAgo);

    // Prune entries older than today from the daily window
    const startOfToday = this.getStartOfDay(now);
    if (startOfToday > record.dayWindowStart) {
      record.dailyCosts = record.dailyCosts.filter((c) => c.timestamp >= startOfToday);
      record.dayWindowStart = startOfToday;
    }
  }

  private sumCosts(costs: { amount: number }[]): number {
    return costs.reduce((sum, c) => sum + c.amount, 0);
  }

  private getStartOfDay(timestamp: number): number {
    const date = new Date(timestamp);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  }
}
