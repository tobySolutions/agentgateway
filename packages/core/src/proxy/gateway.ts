import { createServer, IncomingMessage, ServerResponse, Server } from "node:http";
import { EventEmitter } from "node:events";
import { Provider, AgentConfig, extractAgentId, ProxyResult } from "./providers/base.js";
import { AnthropicProvider } from "./providers/anthropic.js";
import { OpenAIProvider } from "./providers/openai.js";
import { sendSSEError } from "./streaming.js";
import { AgentManager } from "../agents/agent-manager.js";
import { AgentRegistry, GatewayConfig } from "../agents/registry.js";
import { PolicyEngine } from "../policies/engine.js";
import { BudgetTracker } from "../budget/tracker.js";
import { RateLimiter } from "../budget/limiter.js";
import { CircuitBreaker } from "../circuit-breaker/breaker.js";
import { AuditLogger, AuditEntry } from "../audit/logger.js";

export interface GatewayOptions {
  port?: number;
  host?: string;
  configPath?: string;
  config?: GatewayConfig;
}

export interface GatewayEvents {
  request: [AuditEntry];
  agentPaused: [string, string];
  agentResumed: [string];
  error: [Error];
  started: [{ port: number; host: string }];
}

export class Gateway extends EventEmitter {
  private server: Server | null = null;
  private providers: Map<string, Provider> = new Map();
  private agentManager: AgentManager;
  private policyEngine: PolicyEngine;
  private budgetTracker: BudgetTracker;
  private rateLimiters: Map<string, RateLimiter> = new Map();
  private circuitBreakers: Map<string, CircuitBreaker> = new Map();
  private auditLogger: AuditLogger;
  private config: GatewayConfig;
  private port: number;
  private host: string;

  constructor(options: GatewayOptions = {}) {
    super();

    this.port = options.port ?? 8080;
    this.host = options.host ?? "0.0.0.0";

    // Load or use provided config
    if (options.config) {
      this.config = options.config;
    } else if (options.configPath) {
      const registry = new AgentRegistry();
      this.config = registry.loadFromFile(options.configPath);
    } else {
      this.config = { agents: {}, gateway: { port: this.port }, policies: [] };
    }

    if (this.config.gateway?.port) {
      this.port = this.config.gateway.port;
    }

    // Initialize providers
    this.registerProvider(new AnthropicProvider());
    this.registerProvider(new OpenAIProvider());

    // Initialize subsystems
    this.agentManager = new AgentManager(this.config.agents);
    this.policyEngine = new PolicyEngine(this.config.policies ?? []);
    this.budgetTracker = new BudgetTracker();
    this.auditLogger = new AuditLogger();

    // Initialize per-agent rate limiters and circuit breakers
    for (const [agentId, agentConfig] of Object.entries(this.config.agents)) {
      // Parse rate limit string (e.g., "100/min")
      const rateLimit = this.parseRateLimit(agentConfig.rateLimit);
      this.rateLimiters.set(agentId, new RateLimiter(rateLimit.tokens, rateLimit.intervalMs));

      // Circuit breaker
      const cbConfig = agentConfig.circuitBreaker ?? {
        errorThreshold: 5,
        resetTimeout: 30000,
        halfOpenRequests: 3,
      };
      this.circuitBreakers.set(
        agentId,
        new CircuitBreaker(cbConfig.errorThreshold, cbConfig.resetTimeout, cbConfig.halfOpenRequests),
      );
    }

    // Wire budget tracker to agent manager
    this.budgetTracker.on("budgetExceeded", (agentId: string, reason: string) => {
      this.agentManager.pauseAgent(agentId, reason);
      this.emit("agentPaused", agentId, reason);
    });
  }

  registerProvider(provider: Provider): void {
    this.providers.set(provider.name, provider);
  }

  getAgentManager(): AgentManager {
    return this.agentManager;
  }

  getBudgetTracker(): BudgetTracker {
    return this.budgetTracker;
  }

  getAuditLogger(): AuditLogger {
    return this.auditLogger;
  }

  async start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = createServer((req, res) => this.handleRequest(req, res));

      this.server.listen(this.port, this.host, () => {
        this.emit("started", { port: this.port, host: this.host });
        resolve();
      });

      this.server.on("error", (err) => {
        this.emit("error", err);
      });
    });
  }

  async stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.server) {
        resolve();
        return;
      }
      this.server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  getPort(): number {
    return this.port;
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Health check endpoint
    if (req.url === "/health" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok", uptime: process.uptime() }));
      return;
    }

    // Status endpoint (for CLI and dashboard)
    if (req.url === "/api/status" && req.method === "GET") {
      this.handleStatusRequest(res);
      return;
    }

    // Agent management endpoints
    if (req.url?.startsWith("/api/agents/") && req.method === "POST") {
      this.handleAgentCommand(req, res);
      return;
    }

    // Budget update endpoint
    if (req.url?.startsWith("/api/budget/") && req.method === "PUT") {
      this.handleBudgetUpdate(req, res);
      return;
    }

    // Audit log endpoint
    if (req.url === "/api/logs" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(this.auditLogger.getRecentEntries(100)));
      return;
    }

    // Proxy request
    try {
      await this.proxyRequest(req, res);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.emit("error", error);

      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Internal Gateway Error", message: error.message }));
      }
    }
  }

  private async proxyRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // 1. Identify the agent
    const agentId = extractAgentId(req);
    if (!agentId) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Missing x-agent-id header" }));
      return;
    }

    const agentConfig = this.config.agents[agentId];
    if (!agentConfig) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: `Unknown agent: ${agentId}` }));
      return;
    }

    // 2. Check if agent is paused
    const agentState = this.agentManager.getAgentState(agentId);
    if (agentState && agentState.status === "paused") {
      res.writeHead(429, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: "Agent paused",
          reason: agentState.pauseReason,
          agent: agentId,
        }),
      );
      return;
    }

    // 3. Check circuit breaker
    const breaker = this.circuitBreakers.get(agentId);
    if (breaker && !breaker.allowRequest()) {
      res.writeHead(503, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: "Circuit breaker open",
          state: breaker.getState(),
          agent: agentId,
        }),
      );
      return;
    }

    // 4. Check rate limit
    const limiter = this.rateLimiters.get(agentId);
    if (limiter && !limiter.tryConsume()) {
      res.writeHead(429, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: "Rate limit exceeded",
          retryAfterMs: limiter.getRetryAfter(),
          agent: agentId,
        }),
      );
      return;
    }

    // 5. Evaluate policies
    const policyResult = this.policyEngine.evaluate(agentId, agentState!);
    if (policyResult.action === "deny") {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: "Policy denied request",
          reason: policyResult.reason,
          agent: agentId,
        }),
      );
      return;
    }

    // 6. Find the right provider
    const provider = this.providers.get(agentConfig.provider);
    if (!provider) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: `Unknown provider: ${agentConfig.provider}` }));
      return;
    }

    // 7. Proxy the request
    let result: ProxyResult;
    try {
      result = await provider.proxyRequest(req, res, agentConfig);
    } catch (err) {
      // Record failure in circuit breaker
      if (breaker) breaker.recordFailure();
      this.agentManager.recordError(agentId);
      throw err;
    }

    // 8. Record success/failure in circuit breaker
    if (result.status >= 500) {
      if (breaker) breaker.recordFailure();
      this.agentManager.recordError(agentId);
    } else {
      if (breaker) breaker.recordSuccess();
    }

    // 9. Calculate cost and track budget
    const cost = provider.getRequestCost(result.tokens, result.model);
    this.budgetTracker.recordUsage(agentId, cost, agentConfig.budget);
    this.agentManager.recordCall(agentId, cost, result.tokens);

    // 10. Audit log
    const auditEntry: AuditEntry = {
      timestamp: new Date().toISOString(),
      agentId,
      model: result.model,
      provider: provider.name,
      inputTokens: result.tokens.inputTokens,
      outputTokens: result.tokens.outputTokens,
      cost,
      latencyMs: result.latencyMs,
      status: result.status,
    };
    this.auditLogger.log(auditEntry);
    this.emit("request", auditEntry);
  }

  private handleStatusRequest(res: ServerResponse): void {
    const agents = this.agentManager.getAllAgentStates();
    const status: Record<string, any> = {};

    for (const [agentId, state] of Object.entries(agents)) {
      const breaker = this.circuitBreakers.get(agentId);
      status[agentId] = {
        ...state,
        circuitBreakerState: breaker?.getState() ?? "unknown",
        budgetUsed: this.budgetTracker.getAgentUsage(agentId),
      };
    }

    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        status: "running",
        uptime: process.uptime(),
        agents: status,
      }),
    );
  }

  private async handleAgentCommand(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const parts = (req.url ?? "").split("/");
    const agentId = parts[3];
    const command = parts[4];

    if (!agentId || !this.config.agents[agentId]) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: `Unknown agent: ${agentId}` }));
      return;
    }

    switch (command) {
      case "pause":
        this.agentManager.pauseAgent(agentId, "Manual pause via API");
        this.emit("agentPaused", agentId, "Manual pause via API");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, status: "paused" }));
        break;

      case "resume":
        this.agentManager.resumeAgent(agentId);
        // Reset circuit breaker on resume
        const breaker = this.circuitBreakers.get(agentId);
        if (breaker) breaker.reset();
        this.emit("agentResumed", agentId);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, status: "active" }));
        break;

      default:
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: `Unknown command: ${command}` }));
    }
  }

  private async handleBudgetUpdate(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const parts = (req.url ?? "").split("/");
    const agentId = parts[3];

    if (!agentId || !this.config.agents[agentId]) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: `Unknown agent: ${agentId}` }));
      return;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }
    const body = Buffer.concat(chunks).toString("utf-8");

    try {
      const update = JSON.parse(body);
      const agentConfig = this.config.agents[agentId];

      if (update.maxCostPerHour !== undefined) {
        agentConfig.budget.maxCostPerHour = update.maxCostPerHour;
      }
      if (update.maxCostPerDay !== undefined) {
        agentConfig.budget.maxCostPerDay = update.maxCostPerDay;
      }

      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, budget: agentConfig.budget }));
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Invalid JSON body" }));
    }
  }

  private parseRateLimit(limit: string): { tokens: number; intervalMs: number } {
    const match = limit.match(/^(\d+)\/(sec|min|hour|day)$/);
    if (!match) {
      return { tokens: 100, intervalMs: 60_000 }; // default: 100/min
    }

    const tokens = parseInt(match[1], 10);
    const unit = match[2];

    const intervals: Record<string, number> = {
      sec: 1_000,
      min: 60_000,
      hour: 3_600_000,
      day: 86_400_000,
    };

    return { tokens, intervalMs: intervals[unit] ?? 60_000 };
  }
}
