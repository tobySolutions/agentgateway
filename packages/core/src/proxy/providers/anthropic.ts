import { IncomingMessage, ServerResponse, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  Provider,
  TokenUsage,
  AgentConfig,
  ProxyResult,
  readRequestBody,
  isStreamingRequest,
  extractModelFromBody,
} from "./base.js";
import { MODEL_PRICING } from "../../budget/pricing.js";
import { parseSSEStream } from "../streaming.js";

const ANTHROPIC_API_HOST = "api.anthropic.com";
const ANTHROPIC_API_PATH = "/v1/messages";

export class AnthropicProvider implements Provider {
  name = "anthropic";

  match(req: IncomingMessage): boolean {
    const path = req.url ?? "";
    return (
      path.startsWith("/v1/messages") ||
      path.startsWith("/anthropic/") ||
      req.headers["x-provider"] === "anthropic"
    );
  }

  parseTokens(responseBody: string): TokenUsage {
    try {
      const data = JSON.parse(responseBody);
      const usage = data.usage ?? {};
      return {
        inputTokens: usage.input_tokens ?? 0,
        outputTokens: usage.output_tokens ?? 0,
        cacheReadTokens: usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
      };
    } catch {
      return { inputTokens: 0, outputTokens: 0 };
    }
  }

  getRequestCost(usage: TokenUsage, model: string): number {
    const pricing = MODEL_PRICING[model];
    if (!pricing) {
      return 0;
    }

    let cost = 0;
    cost += (usage.inputTokens / 1_000_000) * pricing.inputPerMillion;
    cost += (usage.outputTokens / 1_000_000) * pricing.outputPerMillion;

    if (usage.cacheReadTokens && pricing.cacheReadPerMillion) {
      cost += (usage.cacheReadTokens / 1_000_000) * pricing.cacheReadPerMillion;
    }
    if (usage.cacheWriteTokens && pricing.cacheWritePerMillion) {
      cost += (usage.cacheWriteTokens / 1_000_000) * pricing.cacheWritePerMillion;
    }

    return cost;
  }

  async proxyRequest(
    req: IncomingMessage,
    res: ServerResponse,
    agentConfig: AgentConfig,
  ): Promise<ProxyResult> {
    const startTime = Date.now();
    const body = await readRequestBody(req);
    const streaming = isStreamingRequest(body);
    const model = extractModelFromBody(body) ?? agentConfig.model;

    const apiKey = agentConfig.apiKey ?? process.env.ANTHROPIC_API_KEY ?? "";

    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    };

    const anthropicBeta = req.headers["anthropic-beta"];
    if (typeof anthropicBeta === "string") {
      headers["anthropic-beta"] = anthropicBeta;
    }

    return new Promise<ProxyResult>((resolve, reject) => {
      const proxyReq = httpsRequest(
        {
          hostname: ANTHROPIC_API_HOST,
          port: 443,
          path: ANTHROPIC_API_PATH,
          method: "POST",
          headers,
        },
        (proxyRes) => {
          const statusCode = proxyRes.statusCode ?? 500;

          // Forward response headers
          const responseHeaders = proxyRes.headers;
          for (const [key, value] of Object.entries(responseHeaders)) {
            if (value !== undefined) {
              res.setHeader(key, value);
            }
          }

          if (streaming && statusCode === 200) {
            res.writeHead(statusCode);

            const tokenAccumulator: TokenUsage = {
              inputTokens: 0,
              outputTokens: 0,
            };

            parseSSEStream(proxyRes, res, (event) => {
              if (event.type === "message_start" && event.data?.message?.usage) {
                tokenAccumulator.inputTokens += event.data.message.usage.input_tokens ?? 0;
              }
              if (event.type === "message_delta" && event.data?.usage) {
                tokenAccumulator.outputTokens += event.data.usage.output_tokens ?? 0;
              }
            });

            proxyRes.on("end", () => {
              const latencyMs = Date.now() - startTime;
              resolve({
                status: statusCode,
                tokens: tokenAccumulator,
                model,
                latencyMs,
              });
            });

            proxyRes.on("error", reject);
          } else {
            // Non-streaming: collect full response
            const chunks: Buffer[] = [];
            proxyRes.on("data", (chunk: Buffer) => chunks.push(chunk));
            proxyRes.on("end", () => {
              const responseBody = Buffer.concat(chunks).toString("utf-8");
              const tokens = this.parseTokens(responseBody);
              const latencyMs = Date.now() - startTime;

              res.writeHead(statusCode, { "content-type": "application/json" });
              res.end(responseBody);

              resolve({
                status: statusCode,
                tokens,
                model,
                latencyMs,
              });
            });
            proxyRes.on("error", reject);
          }
        },
      );

      proxyReq.on("error", (err) => {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Bad Gateway", message: err.message }));
        reject(err);
      });

      proxyReq.write(body);
      proxyReq.end();
    });
  }
}
