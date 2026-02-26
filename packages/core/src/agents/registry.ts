import { readFileSync } from "node:fs";
import { parse as parseYAML } from "yaml";
import { AgentConfig } from "../proxy/providers/base.js";

export interface PolicyRule {
  name: string;
  condition: string;
  action: "pause" | "deny" | "alert" | "throttle";
  params?: Record<string, any>;
}

export interface DashboardConfig {
  port: number;
  host?: string;
}

export interface GatewayConfig {
  agents: Record<string, AgentConfig>;
  gateway?: {
    port: number;
    host?: string;
  };
  dashboard?: DashboardConfig;
  policies?: PolicyRule[];
  audit?: {
    logFile?: string;
    maxEntries?: number;
  };
}

interface RawYAMLConfig {
  agents?: Record<string, RawAgentConfig>;
  gateway?: {
    port?: number;
    host?: string;
  };
  dashboard?: {
    port?: number;
    host?: string;
  };
  policies?: RawPolicyConfig[];
  audit?: {
    log_file?: string;
    max_entries?: number;
  };
}

interface RawAgentConfig {
  model: string;
  provider: string;
  api_key?: string;
  budget?: {
    max_cost_per_hour?: number;
    max_cost_per_day?: number;
    max_cost_total?: number;
  };
  rate_limit?: string;
  circuit_breaker?: {
    error_threshold?: number;
    reset_timeout?: number;
    half_open_requests?: number;
  };
  tags?: string[];
}

interface RawPolicyConfig {
  name: string;
  condition: string;
  action: string;
  params?: Record<string, any>;
}

export class AgentRegistry {
  /**
   * Load a gateway configuration from a YAML file.
   */
  loadFromFile(filePath: string): GatewayConfig {
    const content = readFileSync(filePath, "utf-8");
    return this.parse(content);
  }

  /**
   * Parse a YAML string into a GatewayConfig.
   */
  parse(yamlContent: string): GatewayConfig {
    const raw = parseYAML(yamlContent) as RawYAMLConfig;
    return this.normalize(raw);
  }

  /**
   * Normalize raw YAML config (snake_case) to internal format (camelCase).
   */
  private normalize(raw: RawYAMLConfig): GatewayConfig {
    const agents: Record<string, AgentConfig> = {};

    if (raw.agents) {
      for (const [id, rawAgent] of Object.entries(raw.agents)) {
        agents[id] = this.normalizeAgent(id, rawAgent);
      }
    }

    const config: GatewayConfig = {
      agents,
    };

    if (raw.gateway) {
      config.gateway = {
        port: raw.gateway.port ?? 8080,
        host: raw.gateway.host,
      };
    }

    if (raw.dashboard) {
      config.dashboard = {
        port: raw.dashboard.port ?? 4040,
        host: raw.dashboard.host,
      };
    }

    if (raw.policies) {
      config.policies = raw.policies.map((p) => this.normalizePolicy(p));
    }

    if (raw.audit) {
      config.audit = {
        logFile: raw.audit.log_file,
        maxEntries: raw.audit.max_entries,
      };
    }

    return config;
  }

  private normalizeAgent(id: string, raw: RawAgentConfig): AgentConfig {
    return {
      name: id,
      model: raw.model,
      provider: raw.provider,
      apiKey: raw.api_key,
      budget: {
        maxCostPerHour: raw.budget?.max_cost_per_hour ?? 10.0,
        maxCostPerDay: raw.budget?.max_cost_per_day,
        maxCostTotal: raw.budget?.max_cost_total,
      },
      rateLimit: raw.rate_limit ?? "100/min",
      circuitBreaker: raw.circuit_breaker
        ? {
            errorThreshold: raw.circuit_breaker.error_threshold ?? 5,
            resetTimeout: raw.circuit_breaker.reset_timeout ?? 30000,
            halfOpenRequests: raw.circuit_breaker.half_open_requests ?? 3,
          }
        : undefined,
      tags: raw.tags,
    };
  }

  private normalizePolicy(raw: RawPolicyConfig): PolicyRule {
    return {
      name: raw.name,
      condition: raw.condition,
      action: raw.action as PolicyRule["action"],
      params: raw.params,
    };
  }

  /**
   * Validate a gateway config and return any errors.
   */
  validate(config: GatewayConfig): string[] {
    const errors: string[] = [];

    if (!config.agents || Object.keys(config.agents).length === 0) {
      errors.push("No agents configured");
    }

    for (const [id, agent] of Object.entries(config.agents)) {
      if (!agent.model) {
        errors.push(`Agent '${id}' missing required field 'model'`);
      }
      if (!agent.provider) {
        errors.push(`Agent '${id}' missing required field 'provider'`);
      }
      if (!["anthropic", "openai"].includes(agent.provider)) {
        errors.push(`Agent '${id}' has unknown provider '${agent.provider}'`);
      }
      if (agent.budget.maxCostPerHour <= 0) {
        errors.push(`Agent '${id}' budget.maxCostPerHour must be positive`);
      }

      // Validate rate limit format
      const rlMatch = agent.rateLimit.match(/^(\d+)\/(sec|min|hour|day)$/);
      if (!rlMatch) {
        errors.push(
          `Agent '${id}' rate_limit '${agent.rateLimit}' is invalid. Use format like '100/min'`,
        );
      }
    }

    return errors;
  }
}
