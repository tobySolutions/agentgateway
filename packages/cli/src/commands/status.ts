import { Command } from "commander";
import chalk from "chalk";
import http from "node:http";
import Table from "cli-table3";

export const statusCommand = new Command("status")
  .description("Show status of all agents in the running gateway")
  .option("-p, --port <number>", "Gateway port", parseInt, 8080)
  .option("--host <host>", "Gateway host", "localhost")
  .option("-j, --json", "Output as JSON")
  .action(async (options) => {
    const { port, host, json } = options;

    try {
      const data = await fetchStatus(host, port);

      if (json) {
        console.log(JSON.stringify(data, null, 2));
        return;
      }

      console.log(chalk.bold("\n  agentgateway status\n"));
      console.log(chalk.gray(`  Gateway: ${host}:${port}`));
      console.log(chalk.gray(`  Uptime:  ${formatUptime(data.uptime)}`));
      console.log(chalk.gray(`  Status:  ${chalk.green(data.status)}\n`));

      const agents = data.agents ?? {};
      const agentIds = Object.keys(agents);

      if (agentIds.length === 0) {
        console.log(chalk.gray("  No agents configured.\n"));
        return;
      }

      const table = new Table({
        head: [
          chalk.gray("Agent"),
          chalk.gray("Status"),
          chalk.gray("Cost/hr"),
          chalk.gray("Total Cost"),
          chalk.gray("Calls"),
          chalk.gray("Errors"),
          chalk.gray("Circuit"),
          chalk.gray("Last Call"),
        ],
        style: {
          head: [],
          border: ["gray"],
        },
        chars: {
          top: "",
          "top-mid": "",
          "top-left": "",
          "top-right": "",
          bottom: "",
          "bottom-mid": "",
          "bottom-left": "",
          "bottom-right": "",
          left: "  ",
          "left-mid": "",
          mid: "",
          "mid-mid": "",
          right: "",
          "right-mid": "",
          middle: "  ",
        },
      });

      for (const id of agentIds) {
        const agent = agents[id];
        const statusColor =
          agent.status === "active"
            ? chalk.green
            : agent.status === "paused"
              ? chalk.yellow
              : agent.status === "error"
                ? chalk.red
                : chalk.gray;

        const circuitColor =
          agent.circuitBreakerState === "CLOSED"
            ? chalk.green
            : agent.circuitBreakerState === "OPEN"
              ? chalk.red
              : chalk.yellow;

        const costHr =
          agent.budgetUsed?.costThisHour !== undefined
            ? `$${agent.budgetUsed.costThisHour.toFixed(4)}`
            : "--";

        table.push([
          chalk.cyan(id),
          statusColor(agent.status),
          chalk.green(costHr),
          chalk.green(`$${agent.totalCost.toFixed(4)}`),
          agent.callCount.toString(),
          agent.errorCount > 0 ? chalk.red(agent.errorCount.toString()) : "0",
          circuitColor(agent.circuitBreakerState ?? "CLOSED"),
          agent.lastCallAt ? formatTime(agent.lastCallAt) : chalk.gray("--"),
        ]);
      }

      console.log(table.toString());
      console.log("");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(chalk.red(`\n  Could not connect to gateway at ${host}:${port}`));
      console.error(chalk.gray(`  Error: ${message}`));
      console.error(chalk.gray(`  Is the gateway running? Try: agentgateway start\n`));
      process.exit(1);
    }
  });

function fetchStatus(host: string, port: number): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://${host}:${port}/api/status`, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        try {
          const body = Buffer.concat(chunks).toString("utf-8");
          resolve(JSON.parse(body));
        } catch (err) {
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

function formatUptime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);

  if (h > 0) {
    return `${h}h ${pad(m)}m ${pad(s)}s`;
  }
  return `${m}m ${pad(s)}s`;
}

function formatTime(isoString: string): string {
  const date = new Date(isoString);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function pad(n: number): string {
  return n < 10 ? "0" + n : String(n);
}
