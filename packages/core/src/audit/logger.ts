import { appendFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface AuditEntry {
  timestamp: string;
  agentId: string;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  latencyMs: number;
  status: number;
  error?: string;
  metadata?: Record<string, any>;
}

export interface AuditSummary {
  totalRequests: number;
  totalCost: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  averageLatencyMs: number;
  errorCount: number;
  byAgent: Record<
    string,
    {
      requests: number;
      cost: number;
      errors: number;
      avgLatencyMs: number;
    }
  >;
  byModel: Record<
    string,
    {
      requests: number;
      cost: number;
      inputTokens: number;
      outputTokens: number;
    }
  >;
}

export class AuditLogger {
  private entries: AuditEntry[] = [];
  private maxEntries: number;
  private logFile: string | null;
  private writeToStdout: boolean;

  constructor(options?: {
    maxEntries?: number;
    logFile?: string;
    writeToStdout?: boolean;
  }) {
    this.maxEntries = options?.maxEntries ?? 10_000;
    this.logFile = options?.logFile ?? null;
    this.writeToStdout = options?.writeToStdout ?? false;

    // Ensure log directory exists
    if (this.logFile) {
      const dir = dirname(this.logFile);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
    }
  }

  /**
   * Log an audit entry.
   */
  log(entry: AuditEntry): void {
    this.entries.push(entry);

    // Trim in-memory log if it exceeds max
    if (this.entries.length > this.maxEntries) {
      this.entries = this.entries.slice(-Math.floor(this.maxEntries * 0.75));
    }

    // Write to file if configured
    if (this.logFile) {
      const line = JSON.stringify(entry) + "\n";
      try {
        appendFileSync(this.logFile, line, "utf-8");
      } catch {
        // Silently skip file write errors
      }
    }

    // Write to stdout if configured
    if (this.writeToStdout) {
      const summary = this.formatEntry(entry);
      process.stdout.write(summary + "\n");
    }
  }

  /**
   * Get recent audit entries.
   */
  getRecentEntries(count: number = 50): AuditEntry[] {
    return this.entries.slice(-count);
  }

  /**
   * Get entries for a specific agent.
   */
  getEntriesForAgent(agentId: string, count: number = 50): AuditEntry[] {
    return this.entries.filter((e) => e.agentId === agentId).slice(-count);
  }

  /**
   * Query entries by time range.
   */
  getEntriesByTimeRange(startTime: string, endTime: string): AuditEntry[] {
    const start = new Date(startTime).getTime();
    const end = new Date(endTime).getTime();

    return this.entries.filter((e) => {
      const ts = new Date(e.timestamp).getTime();
      return ts >= start && ts <= end;
    });
  }

  /**
   * Generate a summary of all logged entries.
   */
  getSummary(): AuditSummary {
    const summary: AuditSummary = {
      totalRequests: this.entries.length,
      totalCost: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      averageLatencyMs: 0,
      errorCount: 0,
      byAgent: {},
      byModel: {},
    };

    let totalLatency = 0;

    for (const entry of this.entries) {
      summary.totalCost += entry.cost;
      summary.totalInputTokens += entry.inputTokens;
      summary.totalOutputTokens += entry.outputTokens;
      totalLatency += entry.latencyMs;

      if (entry.status >= 400) {
        summary.errorCount++;
      }

      // Per-agent summary
      if (!summary.byAgent[entry.agentId]) {
        summary.byAgent[entry.agentId] = {
          requests: 0,
          cost: 0,
          errors: 0,
          avgLatencyMs: 0,
        };
      }
      const agentSummary = summary.byAgent[entry.agentId];
      agentSummary.requests++;
      agentSummary.cost += entry.cost;
      if (entry.status >= 400) agentSummary.errors++;
      agentSummary.avgLatencyMs += entry.latencyMs;

      // Per-model summary
      if (!summary.byModel[entry.model]) {
        summary.byModel[entry.model] = {
          requests: 0,
          cost: 0,
          inputTokens: 0,
          outputTokens: 0,
        };
      }
      const modelSummary = summary.byModel[entry.model];
      modelSummary.requests++;
      modelSummary.cost += entry.cost;
      modelSummary.inputTokens += entry.inputTokens;
      modelSummary.outputTokens += entry.outputTokens;
    }

    // Calculate averages
    if (this.entries.length > 0) {
      summary.averageLatencyMs = totalLatency / this.entries.length;
    }

    for (const agentSummary of Object.values(summary.byAgent)) {
      if (agentSummary.requests > 0) {
        agentSummary.avgLatencyMs = agentSummary.avgLatencyMs / agentSummary.requests;
      }
    }

    return summary;
  }

  /**
   * Get the total number of logged entries.
   */
  getEntryCount(): number {
    return this.entries.length;
  }

  /**
   * Clear all in-memory entries.
   */
  clear(): void {
    this.entries = [];
  }

  /**
   * Format an entry for display.
   */
  private formatEntry(entry: AuditEntry): string {
    const cost = entry.cost.toFixed(6);
    const tokens = `${entry.inputTokens}in/${entry.outputTokens}out`;
    return `[${entry.timestamp}] ${entry.agentId} ${entry.provider}/${entry.model} ${tokens} $${cost} ${entry.latencyMs}ms ${entry.status}`;
  }
}
