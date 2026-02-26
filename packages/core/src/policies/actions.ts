/**
 * Policy actions that can be taken when a condition matches.
 */

export type PolicyActionType = "pause" | "deny" | "alert" | "throttle";

export interface PolicyActionResult {
  action: PolicyActionType | "allow";
  reason: string;
  params?: Record<string, any>;
}

export function createDenyResult(reason: string): PolicyActionResult {
  return { action: "deny", reason };
}

export function createPauseResult(reason: string): PolicyActionResult {
  return { action: "pause", reason };
}

export function createAlertResult(reason: string, params?: Record<string, any>): PolicyActionResult {
  return { action: "alert", reason, params };
}

export function createThrottleResult(
  reason: string,
  params?: Record<string, any>,
): PolicyActionResult {
  return { action: "throttle", reason, params };
}

export function createAllowResult(): PolicyActionResult {
  return { action: "allow", reason: "" };
}

/**
 * Execute a policy action. Returns true if the request should proceed.
 */
export function shouldAllowRequest(result: PolicyActionResult): boolean {
  return result.action === "allow" || result.action === "alert";
}
