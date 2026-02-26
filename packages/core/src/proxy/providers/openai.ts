import { IncomingMessage, ServerResponse } from "node:http";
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

const OPENAI_API_HOST = "api.openai.com";
const OPENAI_API_PATH = "/v1/chat/completions";

export class OpenAIProvider implements Provider {
  name = "openai";

  match(req: IncomingMessage): boolean {
    const path = req.url ?? "";
    return (
      path.startsWith("/v1/chat/completions") ||
      path.startsWith("/openai/") ||
      req.headers["x-provider"] === "openai"
    );
  }

  parseTokens(responseBody: string): TokenUsage {
    try {
      const data = JSON.parse(responseBody);
      const usage = data.usage ?? {};
      return {
        inputTokens: usage.prompt_tokens ?? 0,
        outputTokens: usage.completion_tokens ?? 0,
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

    const apiKey = agentConfig.apiKey ?? process.env.OPENAI_API_KEY ?? "";

    const headers: Record<string, string> = {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    };

    const org = req.headers["openai-organization"];
    if (typeof org === "string") {
      headers["openai-organization"] = org;
    }

    return new Promise<ProxyResult>((resolve, reject) => {
      const proxyReq = httpsRequest(
        {
          hostname: OPENAI_API_HOST,
          port: 443,
          path: OPENAI_API_PATH,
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

            let chunkCount = 0;

            parseSSEStream(proxyRes, res, (event) => {
              // OpenAI streams token usage in the final chunk (if requested)
              if (event.data?.usage) {
                tokenAccumulator.inputTokens = event.data.usage.prompt_tokens ?? 0;
                tokenAccumulator.outputTokens = event.data.usage.completion_tokens ?? 0;
              }
              // Estimate from chunk count if usage not present
              if (event.data?.choices?.[0]?.delta?.content) {
                chunkCount++;
              }
            });

            proxyRes.on("end", () => {
              // If no usage reported in stream, estimate from chunks
              if (tokenAccumulator.outputTokens === 0 && chunkCount > 0) {
                tokenAccumulator.outputTokens = Math.ceil(chunkCount * 4);
              }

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
            // Non-streaming response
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
