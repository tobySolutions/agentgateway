import { IncomingMessage, ServerResponse } from "node:http";

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export interface AgentConfig {
  name: string;
  model: string;
  provider: string;
  apiKey?: string;
  budget: {
    maxCostPerHour: number;
    maxCostPerDay?: number;
    maxCostTotal?: number;
  };
  rateLimit: string;
  circuitBreaker?: {
    errorThreshold: number;
    resetTimeout: number;
    halfOpenRequests: number;
  };
  tags?: string[];
}

export interface ProxyResult {
  status: number;
  tokens: TokenUsage;
  model: string;
  latencyMs: number;
}

export interface Provider {
  /** Unique provider name (e.g. "anthropic", "openai") */
  name: string;

  /** Check whether this provider handles the incoming request */
  match(req: IncomingMessage): boolean;

  /** Extract token usage from a completed (non-streaming) response body */
  parseTokens(responseBody: string): TokenUsage;

  /** Calculate the dollar cost for a given token usage on a specific model */
  getRequestCost(usage: TokenUsage, model: string): number;

  /** Proxy the request to the upstream API and stream the response back */
  proxyRequest(
    req: IncomingMessage,
    res: ServerResponse,
    agentConfig: AgentConfig,
  ): Promise<ProxyResult>;
}

export function extractAgentId(req: IncomingMessage): string | null {
  const header = req.headers["x-agent-id"];
  if (typeof header === "string" && header.length > 0) {
    return header;
  }
  return null;
}

export function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

export function isStreamingRequest(body: string): boolean {
  try {
    const parsed = JSON.parse(body);
    return parsed.stream === true;
  } catch {
    return false;
  }
}

export function extractModelFromBody(body: string): string | null {
  try {
    const parsed = JSON.parse(body);
    return parsed.model ?? null;
  } catch {
    return null;
  }
}
