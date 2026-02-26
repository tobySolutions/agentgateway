import { IncomingMessage, ServerResponse } from "node:http";
import { Readable, Transform } from "node:stream";

export interface SSEEvent {
  type: string;
  data: Record<string, any> | null;
  raw: string;
}

export type SSEEventHandler = (event: SSEEvent) => void;

/**
 * Parse a Server-Sent Events stream, forwarding data to the client
 * while inspecting each event through the handler callback.
 *
 * This function pipes the upstream response to the client response
 * while intercepting each SSE event for token counting and metrics.
 */
export function parseSSEStream(
  upstream: IncomingMessage,
  downstream: ServerResponse,
  onEvent: SSEEventHandler,
): void {
  let buffer = "";

  const transform = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      const text = chunk.toString("utf-8");
      buffer += text;

      // Process complete SSE events (double newline delimited)
      const parts = buffer.split("\n\n");
      // Keep the last part as it may be incomplete
      buffer = parts.pop() ?? "";

      for (const part of parts) {
        if (part.trim().length === 0) continue;

        const event = parseSSEEvent(part);
        if (event) {
          try {
            onEvent(event);
          } catch {
            // Handler errors should not break the stream
          }
        }
      }

      // Always forward the raw chunk to the client unchanged
      callback(null, chunk);
    },

    flush(callback) {
      // Process any remaining buffered data
      if (buffer.trim().length > 0) {
        const event = parseSSEEvent(buffer);
        if (event) {
          try {
            onEvent(event);
          } catch {
            // Handler errors should not break the stream
          }
        }
      }
      callback();
    },
  });

  upstream.pipe(transform).pipe(downstream, { end: true });
}

/**
 * Parse a single SSE event block into a structured event object.
 */
function parseSSEEvent(block: string): SSEEvent | null {
  const lines = block.split("\n");
  let eventType = "message";
  let dataLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith("event:")) {
      eventType = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      const value = line.slice(5).trim();
      dataLines.push(value);
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  const rawData = dataLines.join("\n");

  // Handle "[DONE]" sentinel
  if (rawData === "[DONE]") {
    return { type: "done", data: null, raw: rawData };
  }

  let parsedData: Record<string, any> | null = null;
  try {
    parsedData = JSON.parse(rawData);
  } catch {
    parsedData = null;
  }

  return {
    type: eventType,
    data: parsedData,
    raw: rawData,
  };
}

/**
 * Create a synthetic SSE error event and send it to the client.
 */
export function sendSSEError(
  res: ServerResponse,
  error: string,
  code: string = "gateway_error",
): void {
  const event = {
    type: "error",
    error: { type: code, message: error },
  };
  res.write(`event: error\ndata: ${JSON.stringify(event)}\n\n`);
  res.end();
}

/**
 * Count tokens from accumulated SSE stream data.
 * This is used as a fallback estimation when the provider
 * does not include usage data in the stream.
 */
export function estimateTokensFromChunks(chunks: string[]): number {
  const totalChars = chunks.reduce((sum, c) => sum + c.length, 0);
  // Rough estimate: ~4 characters per token
  return Math.ceil(totalChars / 4);
}
