import { Command } from "commander";
import chalk from "chalk";
import http from "node:http";

export const pauseCommand = new Command("pause")
  .description("Pause or resume an agent")
  .argument("<agent-id>", "The agent ID to pause or resume")
  .option("-r, --resume", "Resume the agent instead of pausing")
  .option("-p, --port <number>", "Gateway port", parseInt, 8080)
  .option("--host <host>", "Gateway host", "localhost")
  .action(async (agentId: string, options) => {
    const { resume, port, host } = options;
    const action = resume ? "resume" : "pause";

    try {
      const result = await sendCommand(host, port, agentId, action);

      if (result.ok) {
        if (action === "pause") {
          console.log(chalk.yellow(`\n  Agent '${agentId}' paused.`));
          console.log(chalk.gray(`  Resume with: agentgateway pause ${agentId} --resume\n`));
        } else {
          console.log(chalk.green(`\n  Agent '${agentId}' resumed.\n`));
        }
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

function sendCommand(
  host: string,
  port: number,
  agentId: string,
  action: string,
): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: host,
        port,
        path: `/api/agents/${agentId}/${action}`,
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
      },
      (res) => {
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
      },
    );

    req.on("error", reject);
    req.setTimeout(5000, () => {
      req.destroy(new Error("Connection timed out"));
    });

    req.end();
  });
}
