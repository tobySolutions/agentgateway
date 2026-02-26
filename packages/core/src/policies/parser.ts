import { AgentState } from "../agents/agent-state.js";

/**
 * Supported comparison operators in policy conditions.
 */
export type ComparisonOp = ">" | ">=" | "<" | "<=" | "==" | "!=";

export interface ParsedCondition {
  field: string;
  operator: ComparisonOp;
  value: number | string;
}

/**
 * Parse a policy condition string into a structured condition.
 *
 * Supported condition formats:
 *   - "error_rate > 0.5"
 *   - "cost_this_hour >= 10.0"
 *   - "calls_this_hour > 500"
 *   - "status == paused"
 */
export function parseCondition(condition: string): ParsedCondition {
  const operators: ComparisonOp[] = [">=", "<=", "!=", "==", ">", "<"];
  let matchedOp: ComparisonOp | null = null;
  let parts: string[] = [];

  for (const op of operators) {
    const idx = condition.indexOf(op);
    if (idx !== -1) {
      matchedOp = op;
      parts = [condition.slice(0, idx).trim(), condition.slice(idx + op.length).trim()];
      break;
    }
  }

  if (!matchedOp || parts.length !== 2) {
    throw new Error(`Invalid condition syntax: '${condition}'`);
  }

  const field = parts[0];
  const rawValue = parts[1];

  // Try to parse as number
  const numValue = parseFloat(rawValue);
  const value = isNaN(numValue) ? rawValue : numValue;

  return { field, operator: matchedOp, value };
}

/**
 * Map a condition field name to a value from the agent state.
 */
export function resolveField(field: string, state: AgentState): number | string {
  const fieldMap: Record<string, () => number | string> = {
    error_rate: () => {
      if (state.callsThisHour === 0) return 0;
      return state.errorsThisHour / state.callsThisHour;
    },
    cost_this_hour: () => state.costThisHour,
    cost_today: () => state.costToday,
    total_cost: () => state.totalCost,
    calls_this_hour: () => state.callsThisHour,
    call_count: () => state.callCount,
    error_count: () => state.errorCount,
    errors_this_hour: () => state.errorsThisHour,
    status: () => state.status,
    input_tokens: () => state.totalInputTokens,
    output_tokens: () => state.totalOutputTokens,
  };

  const resolver = fieldMap[field];
  if (!resolver) {
    throw new Error(`Unknown condition field: '${field}'`);
  }

  return resolver();
}

/**
 * Evaluate a parsed condition against an agent state.
 */
export function evaluateCondition(condition: ParsedCondition, state: AgentState): boolean {
  const fieldValue = resolveField(condition.field, state);
  const targetValue = condition.value;

  // String comparison
  if (typeof fieldValue === "string" || typeof targetValue === "string") {
    const a = String(fieldValue);
    const b = String(targetValue);
    switch (condition.operator) {
      case "==":
        return a === b;
      case "!=":
        return a !== b;
      default:
        return false;
    }
  }

  // Numeric comparison
  const a = fieldValue as number;
  const b = targetValue as number;

  switch (condition.operator) {
    case ">":
      return a > b;
    case ">=":
      return a >= b;
    case "<":
      return a < b;
    case "<=":
      return a <= b;
    case "==":
      return a === b;
    case "!=":
      return a !== b;
    default:
      return false;
  }
}
