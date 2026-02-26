import { createServer, IncomingMessage, ServerResponse, Server } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { Gateway, AuditEntry } from "@agentgateway/core";

const UI_DIR = join(__dirname, "..", "src", "ui");

interface WebSocketFrame {
  fin: boolean;
  opcode: number;
  payload: Buffer;
}

export interface DashboardOptions {
  port?: number;
  host?: string;
  gateway: Gateway;
}

export class DashboardServer {
  private server: Server | null = null;
  private wsClients: Set<any> = new Set();
  private port: number;
  private host: string;
  private gateway: Gateway;
  private statusInterval: NodeJS.Timeout | null = null;

  constructor(options: DashboardOptions) {
    this.port = options.port ?? 4040;
    this.host = options.host ?? "0.0.0.0";
    this.gateway = options.gateway;
  }

  async start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = createServer((req, res) => this.handleHTTP(req, res));

      // Handle WebSocket upgrade
      this.server.on("upgrade", (req, socket, head) => {
        this.handleUpgrade(req, socket, head);
      });

      this.server.listen(this.port, this.host, () => {
        // Start broadcasting status updates
        this.statusInterval = setInterval(() => {
          this.broadcastStatus();
        }, 1000);

        // Listen for gateway events
        this.gateway.on("request", (entry: AuditEntry) => {
          this.broadcast({
            type: "request",
            data: entry,
          });
        });

        this.gateway.on("agentPaused", (agentId: string, reason: string) => {
          this.broadcast({
            type: "agentPaused",
            data: { agentId, reason },
          });
        });

        this.gateway.on("agentResumed", (agentId: string) => {
          this.broadcast({
            type: "agentResumed",
            data: { agentId },
          });
        });

        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    if (this.statusInterval) {
      clearInterval(this.statusInterval);
      this.statusInterval = null;
    }

    for (const client of this.wsClients) {
      try {
        client.end();
      } catch {
        // Ignore close errors
      }
    }
    this.wsClients.clear();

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

  private handleHTTP(req: IncomingMessage, res: ServerResponse): void {
    const url = req.url ?? "/";

    // Serve static files
    if (url === "/" || url === "/index.html") {
      this.serveFile(res, "index.html", "text/html");
    } else if (url === "/dashboard.js") {
      this.serveFile(res, "dashboard.js", "application/javascript");
    } else if (url === "/styles.css") {
      this.serveFile(res, "styles.css", "text/css");
    } else {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not Found");
    }
  }

  private serveFile(res: ServerResponse, filename: string, contentType: string): void {
    try {
      const content = readFileSync(join(UI_DIR, filename), "utf-8");
      res.writeHead(200, { "content-type": contentType });
      res.end(content);
    } catch {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("Internal Server Error");
    }
  }

  private handleUpgrade(req: IncomingMessage, socket: any, head: Buffer): void {
    const key = req.headers["sec-websocket-key"];
    if (!key) {
      socket.destroy();
      return;
    }

    // Compute WebSocket accept key
    const acceptKey = createHash("sha1")
      .update(key + "258EAFA5-E914-47DA-95CA-5AB5DC11650A")
      .digest("base64");

    const responseHeaders = [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${acceptKey}`,
      "",
      "",
    ].join("\r\n");

    socket.write(responseHeaders);
    this.wsClients.add(socket);

    // Send initial status
    const statusPayload = this.getStatusPayload();
    this.sendWsFrame(socket, JSON.stringify(statusPayload));

    socket.on("data", (data: Buffer) => {
      // Parse WebSocket frames (handle ping/pong/close)
      const frame = this.parseWsFrame(data);
      if (frame) {
        if (frame.opcode === 0x8) {
          // Close frame
          this.wsClients.delete(socket);
          socket.end();
        } else if (frame.opcode === 0x9) {
          // Ping - send pong
          this.sendWsRawFrame(socket, 0xa, frame.payload);
        }
      }
    });

    socket.on("close", () => {
      this.wsClients.delete(socket);
    });

    socket.on("error", () => {
      this.wsClients.delete(socket);
    });
  }

  private broadcastStatus(): void {
    const payload = this.getStatusPayload();
    this.broadcast(payload);
  }

  private getStatusPayload(): Record<string, any> {
    const agentManager = this.gateway.getAgentManager();
    const budgetTracker = this.gateway.getBudgetTracker();
    const agents = agentManager.getAllAgentStates();

    const agentData: Record<string, any> = {};
    for (const [id, state] of Object.entries(agents)) {
      const usage = budgetTracker.getAgentUsage(id);
      agentData[id] = {
        status: state.status,
        totalCost: state.totalCost,
        costThisHour: usage.costThisHour,
        callCount: state.callCount,
        callsThisHour: state.callsThisHour,
        errorCount: state.errorCount,
        errorsThisHour: state.errorsThisHour,
        totalInputTokens: state.totalInputTokens,
        totalOutputTokens: state.totalOutputTokens,
        lastCallAt: state.lastCallAt,
        pauseReason: state.pauseReason,
      };
    }

    return {
      type: "status",
      data: {
        uptime: process.uptime(),
        totalCost: budgetTracker.getTotalCost(),
        agents: agentData,
      },
    };
  }

  private broadcast(message: Record<string, any>): void {
    const payload = JSON.stringify(message);
    const deadClients: Set<any> = new Set();

    for (const client of this.wsClients) {
      try {
        this.sendWsFrame(client, payload);
      } catch {
        deadClients.add(client);
      }
    }

    for (const client of deadClients) {
      this.wsClients.delete(client);
    }
  }

  private sendWsFrame(socket: any, payload: string): void {
    this.sendWsRawFrame(socket, 0x1, Buffer.from(payload, "utf-8"));
  }

  private sendWsRawFrame(socket: any, opcode: number, payload: Buffer): void {
    const length = payload.length;
    let header: Buffer;

    if (length < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode; // FIN + opcode
      header[1] = length;
    } else if (length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(length), 2);
    }

    socket.write(Buffer.concat([header, payload]));
  }

  private parseWsFrame(data: Buffer): WebSocketFrame | null {
    if (data.length < 2) return null;

    const fin = (data[0] & 0x80) !== 0;
    const opcode = data[0] & 0x0f;
    const masked = (data[1] & 0x80) !== 0;
    let payloadLength = data[1] & 0x7f;
    let offset = 2;

    if (payloadLength === 126) {
      if (data.length < 4) return null;
      payloadLength = data.readUInt16BE(2);
      offset = 4;
    } else if (payloadLength === 127) {
      if (data.length < 10) return null;
      payloadLength = Number(data.readBigUInt64BE(2));
      offset = 10;
    }

    let maskKey: Buffer | null = null;
    if (masked) {
      if (data.length < offset + 4) return null;
      maskKey = data.subarray(offset, offset + 4);
      offset += 4;
    }

    if (data.length < offset + payloadLength) return null;

    let payload = data.subarray(offset, offset + payloadLength);

    // Unmask if needed
    if (maskKey) {
      const unmasked = Buffer.alloc(payloadLength);
      for (let i = 0; i < payloadLength; i++) {
        unmasked[i] = payload[i] ^ maskKey[i % 4];
      }
      payload = unmasked;
    }

    return { fin, opcode, payload };
  }
}
