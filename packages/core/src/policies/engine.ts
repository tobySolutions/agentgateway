import { AgentState, rolloverWindows } from "../agents/agent-state.js";
import { PolicyRule } from "../agents/registry.js";
import { parseCondition, evaluateCondition } from "./parser.js";
import {
  PolicyActionResult,
  createAllowResult,
  createDenyResult,
  createPauseResult,
  createAlertResult,
  createThrottleResult,
} from "./actions.js";

export interface PolicyEvaluationLog {
  policyName: string;
  condition: string;
  matched: boolean;
  action: string;
  timestamp: string;
}

export class PolicyEngine {
  private rules: PolicyRule[];
  private evaluationLog: PolicyEvaluationLog[] = [];
  private maxLogEntries: number = 1000;

  constructor(rules: PolicyRule[]) {
    this.rules = rules;
  }

  /**
   * Evaluate all policies against an agent's current state.
   * Returns the first matching deny/pause action, or allow if nothing matches.
   */
  evaluate(agentId: string, state: AgentState): PolicyActionResult {
    rolloverWindows(state);

    for (const rule of this.rules) {
      let matched = false;

      try {
        const condition = parseCondition(rule.condition);
        matched = evaluateCondition(condition, state);
      } catch (err) {
        // Log parsing errors but don't block requests
        this.logEvaluation(rule.name, rule.condition, false, "error");
        continue;
      }

      this.logEvaluation(rule.name, rule.condition, matched, rule.action);

      if (matched) {
        switch (rule.action) {
          case "deny":
            return createDenyResult(
              `Policy '${rule.name}' denied request: ${rule.condition}`,
            );

          case "pause":
            return createPauseResult(
              `Policy '${rule.name}' paused agent: ${rule.condition}`,
            );

          case "alert":
            // Alerts don't block requests, but log the event
            return createAlertResult(
              `Policy '${rule.name}' triggered alert: ${rule.condition}`,
              rule.params,
            );

          case "throttle":
            return createThrottleResult(
              `Policy '${rule.name}' throttling: ${rule.condition}`,
              rule.params,
            );

          default:
            break;
        }
      }
    }

    return createAllowResult();
  }

  /**
   * Add a new policy rule at runtime.
   */
  addRule(rule: PolicyRule): void {
    this.rules.push(rule);
  }

  /**
   * Remove a policy rule by name.
   */
  removeRule(name: string): boolean {
    const idx = this.rules.findIndex((r) => r.name === name);
    if (idx === -1) return false;
    this.rules.splice(idx, 1);
    return true;
  }

  /**
   * Get all configured rules.
   */
  getRules(): PolicyRule[] {
    return [...this.rules];
  }

  /**
   * Get the evaluation log.
   */
  getEvaluationLog(limit?: number): PolicyEvaluationLog[] {
    const count = limit ?? this.evaluationLog.length;
    return this.evaluationLog.slice(-count);
  }

  /**
   * Clear the evaluation log.
   */
  clearLog(): void {
    this.evaluationLog = [];
  }

  private logEvaluation(
    policyName: string,
    condition: string,
    matched: boolean,
    action: string,
  ): void {
    this.evaluationLog.push({
      policyName,
      condition,
      matched,
      action,
      timestamp: new Date().toISOString(),
    });

    // Trim log if it gets too large
    if (this.evaluationLog.length > this.maxLogEntries) {
      this.evaluationLog = this.evaluationLog.slice(-Math.floor(this.maxLogEntries / 2));
    }
  }
}
