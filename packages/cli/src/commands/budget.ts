import { Command } from "commander";
import chalk from "chalk";
import http from "node:http";

export const budgetCommand = new Command("budget")
  .description("View or update budget for an agent")
  .argument("<agent-id>", "The agent ID to manage budget for")
  .option("--hourly <amount>", "Set max cost per hour (dollars)", parseFloat)
  .option("--daily <amount>", "Set max cost per day (dollars)", parseFloat)
  .option("-p, --port <number>", "Gateway port", parseInt, 8080)
  .option("--host <host>", "Gateway host", "localhost")
  .action(async (agentId: string, options) => {
    const { port, host, hourly, daily } = options;

    if (hourly === undefined && daily === undefined) {
      // Show current budget info
      try {
        const data = await fetchStatus(host, port);
        const agent = data.agents?.[agentId];

        if (!agent) {
          console.error(chalk.red(`\n  Unknown agent: ${agentId}\n`));
          process.exit(1);
        }

        console.log(chalk.bold(`\n  Budget for '${agentId}'`));
        console.log("");
        console.log(chalk.gray("  Cost this hour:  ") + chalk.green(`$${agent.costThisHour.toFixed(4)}`));
        console.log(chalk.gray("  Cost today:      ") + chalk.green(`$${(agent.budgetUsed?.costToday ?? agent.costToday ?? 0).toFixed(4)}`));
        console.log(chalk.gray("  Total cost:      ") + chalk.green(`$${agent.totalCost.toFixed(4)}`));
        console.log("");
        console.log(chalk.gray("  To update:"));
        console.log(chalk.gray(`    agentgateway budget ${agentId} --hourly 5.00`));
        console.log(chalk.gray(`    agentgateway budget ${agentId} --daily 50.00\n`));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(chalk.red(`\n  Could not reach gateway at ${host}:${port}`));
        console.error(chalk.gray(`  Error: ${message}\n`));
        process.exit(1);
      }
      return;
    }

    // Update budget
    const update: Record<string, number> = {};
    if (hourly !== undefined) update.maxCostPerHour = hourly;
    if (daily !== undefined) update.maxCostPerDay = daily;

    try {
      const result = await updateBudget(host, port, agentId, update);

      if (result.ok) {
        console.log(chalk.green(`\n  Budget updated for '${agentId}':`));
        if (result.budget) {
          console.log(chalk.gray(`    Max cost/hour: $${result.budget.maxCostPerHour.toFixed(2)}`));
          if (result.budget.maxCostPerDay) {
            console.log(chalk.gray(`    Max cost/day:  $${result.budget.maxCostPerDay.toFixed(2)}`));
          }
        }
        console.log("");
      } else {
        console.error(chalk.red(`\n  Failed: ${result.error}\n`));
        process.exit(1);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(chalk.red(`\n  Could not reach gateway at ${host}:${port}`));
      console.error(chalk.gray(`  Error: ${message}\n`));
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

function updateBudget(
  host: string,
  port: number,
  agentId: string,
  update: Record<string, number>,
): Promise<any> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(update);

    const req = http.request(
      {
        hostname: host,
        port,
        path: `/api/budget/${agentId}`,
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          try {
            const responseBody = Buffer.concat(chunks).toString("utf-8");
            resolve(JSON.parse(responseBody));
          } catch {
            reject(new Error("Invalid response from gateway"));
          }
        });
      },
    );

    req.on("error", reject);
    req.setTimeout(5000, () => {
      req.destroy(new Error("Connection timed out"));
    });

    req.write(body);
    req.end();
  });
}
