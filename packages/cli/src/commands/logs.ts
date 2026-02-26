import { Command } from "commander";
import chalk from "chalk";
import http from "node:http";

export const logsCommand = new Command("logs")
  .description("Stream or fetch recent audit logs from the gateway")
  .option("-p, --port <number>", "Gateway port", parseInt, 8080)
  .option("--host <host>", "Gateway host", "localhost")
  .option("-n, --lines <number>", "Number of log entries to show", parseInt, 50)
  .option("-f, --follow", "Follow log output (poll every second)")
  .option("-a, --agent <id>", "Filter by agent ID")
  .option("-j, --json", "Output as JSON")
  .action(async (options) => {
    const { port, host, lines, follow, agent, json } = options;

    if (follow) {
      await followLogs(host, port, agent, json);
    } else {
      await fetchLogs(host, port, lines, agent, json);
    }
  });

async function fetchLogs(
  host: string,
  port: number,
  count: number,
  agentFilter: string | undefined,
  jsonOutput: boolean,
): Promise<void> {
  try {
    const entries = await fetchLogEntries(host, port);
    let filtered = entries;

    if (agentFilter) {
      filtered = entries.filter((e: any) => e.agentId === agentFilter);
    }

    const recent = filtered.slice(-count);

    if (jsonOutput) {
      console.log(JSON.stringify(recent, null, 2));
      return;
    }

    if (recent.length === 0) {
      console.log(chalk.gray("\n  No log entries found.\n"));
      return;
    }

    console.log(chalk.bold("\n  agentgateway logs\n"));

    for (const entry of recent) {
      printLogEntry(entry);
    }

    console.log("");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(chalk.red(`\n  Could not fetch logs from ${host}:${port}`));
    console.error(chalk.gray(`  Error: ${message}\n`));
    process.exit(1);
  }
}

async function followLogs(
  host: string,
  port: number,
  agentFilter: string | undefined,
  jsonOutput: boolean,
): Promise<void> {
  console.log(chalk.bold("\n  agentgateway logs") + chalk.gray(" (following)\n"));

  let lastTimestamp = "";

  const poll = async () => {
    try {
      const entries = await fetchLogEntries(host, port);
      let filtered = entries;

      if (agentFilter) {
        filtered = entries.filter((e: any) => e.agentId === agentFilter);
      }

      // Only show new entries
      const newEntries = lastTimestamp
        ? filtered.filter((e: any) => e.timestamp > lastTimestamp)
        : filtered.slice(-10);

      for (const entry of newEntries) {
        if (jsonOutput) {
          console.log(JSON.stringify(entry));
        } else {
          printLogEntry(entry);
        }
        lastTimestamp = entry.timestamp;
      }
    } catch {
      // Silently retry on connection errors
    }
  };

  // Initial fetch
  await poll();

  // Poll every second
  const interval = setInterval(poll, 1000);

  // Handle graceful shutdown
  const cleanup = () => {
    clearInterval(interval);
    console.log(chalk.gray("\n  Stopped following logs.\n"));
    process.exit(0);
  };

  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);
}

function fetchLogEntries(host: string, port: number): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://${host}:${port}/api/logs`, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        try {
          const body = Buffer.concat(chunks).toString("utf-8");
          resolve(JSON.parse(body));
        } catch {
          reject(new Error("Invalid response from gateway"));
        }
      });
    });

    req.on("error", reject);
    req.setTimeout(5000, () => {
      req.destroy(new Error("Connection timed out"));
    });
  });
}

function printLogEntry(entry: any): void {
  const timestamp = chalk.gray(formatTime(entry.timestamp));
  const agent = chalk.cyan(padRight(entry.agentId, 12));
  const model = chalk.gray(padRight(`${entry.provider}/${entry.model}`, 30));
  const tokens = chalk.gray(`${entry.inputTokens}in/${entry.outputTokens}out`);
  const cost = chalk.green(`$${entry.cost.toFixed(6)}`);
  const latency = chalk.gray(`${entry.latencyMs}ms`);
  const status = entry.status < 400 ? chalk.green(entry.status) : chalk.red(entry.status);

  console.log(`  ${timestamp} ${agent} ${model} ${tokens} ${cost} ${latency} ${status}`);
}

function formatTime(isoString: string): string {
  const date = new Date(isoString);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function pad(n: number): string {
  return n < 10 ? "0" + n : String(n);
}

function padRight(str: string, len: number): string {
  return str.length >= len ? str : str + " ".repeat(len - str.length);
}
