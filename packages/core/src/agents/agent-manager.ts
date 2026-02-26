import { AgentConfig, TokenUsage } from "../proxy/providers/base.js";
import {
  AgentState,
  createAgentState,
  recordCall as stateRecordCall,
  recordError as stateRecordError,
  pauseAgent as statePause,
  resumeAgent as stateResume,
  rolloverWindows,
} from "./agent-state.js";

export class AgentManager {
  private agents: Map<string, AgentState> = new Map();
  private configs: Record<string, AgentConfig>;

  constructor(agentConfigs: Record<string, AgentConfig>) {
    this.configs = agentConfigs;

    // Initialize state for all configured agents
    for (const agentId of Object.keys(agentConfigs)) {
      this.agents.set(agentId, createAgentState(agentId));
    }
  }

  /**
   * Get the current state for an agent. Returns null if the agent is unknown.
   */
  getAgentState(agentId: string): AgentState | null {
    const state = this.agents.get(agentId);
    if (!state) return null;
    rolloverWindows(state);
    return state;
  }

  /**
   * Get all agent states, keyed by agent ID.
   */
  getAllAgentStates(): Record<string, AgentState> {
    const result: Record<string, AgentState> = {};
    for (const [id, state] of this.agents) {
      rolloverWindows(state);
      result[id] = state;
    }
    return result;
  }

  /**
   * Get the config for an agent.
   */
  getAgentConfig(agentId: string): AgentConfig | null {
    return this.configs[agentId] ?? null;
  }

  /**
   * Record a successful API call for an agent.
   */
  recordCall(agentId: string, cost: number, tokens: TokenUsage): void {
    const state = this.agents.get(agentId);
    if (!state) return;
    stateRecordCall(state, cost, tokens);
  }

  /**
   * Record an error for an agent.
   */
  recordError(agentId: string): void {
    const state = this.agents.get(agentId);
    if (!state) return;
    stateRecordError(state);
  }

  /**
   * Pause an agent with a given reason.
   */
  pauseAgent(agentId: string, reason: string): void {
    const state = this.agents.get(agentId);
    if (!state) return;
    statePause(state, reason);
  }

  /**
   * Resume a paused agent.
   */
  resumeAgent(agentId: string): void {
    const state = this.agents.get(agentId);
    if (!state) return;
    stateResume(state);
  }

  /**
   * Register a new agent at runtime.
   */
  registerAgent(agentId: string, config: AgentConfig): void {
    this.configs[agentId] = config;
    if (!this.agents.has(agentId)) {
      this.agents.set(agentId, createAgentState(agentId));
    }
  }

  /**
   * Remove an agent.
   */
  removeAgent(agentId: string): boolean {
    delete this.configs[agentId];
    return this.agents.delete(agentId);
  }

  /**
   * Get the number of registered agents.
   */
  getAgentCount(): number {
    return this.agents.size;
  }

  /**
   * Get list of all agent IDs.
   */
  getAgentIds(): string[] {
    return Array.from(this.agents.keys());
  }

  /**
   * Get agents filtered by status.
   */
  getAgentsByStatus(status: string): AgentState[] {
    const result: AgentState[] = [];
    for (const state of this.agents.values()) {
      rolloverWindows(state);
      if (state.status === status) {
        result.push(state);
      }
    }
    return result;
  }

  /**
   * Get total cost across all agents.
   */
  getTotalCost(): number {
    let total = 0;
    for (const state of this.agents.values()) {
      total += state.totalCost;
    }
    return total;
  }

  /**
   * Get total cost for the current hour across all agents.
   */
  getTotalCostThisHour(): number {
    let total = 0;
    for (const state of this.agents.values()) {
      rolloverWindows(state);
      total += state.costThisHour;
    }
    return total;
  }

  /**
   * Reset all per-agent stats (useful for testing or admin reset).
   */
  resetAllStats(): void {
    for (const [agentId] of this.agents) {
      this.agents.set(agentId, createAgentState(agentId));
    }
  }
}
