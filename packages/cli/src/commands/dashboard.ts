import { Command } from "commander";
import chalk from "chalk";
import { exec } from "node:child_process";
import { platform } from "node:os";
import http from "node:http";

export const dashboardCommand = new Command("dashboard")
  .description("Open the web dashboard in your browser")
  .option("-p, --port <number>", "Dashboard port", parseInt, 4040)
  .option("--host <host>", "Dashboard host", "localhost")
  .option("--no-open", "Print URL without opening browser")
  .action(async (options) => {
    const { port, host } = options;
    const url = `http://${host === "0.0.0.0" ? "localhost" : host}:${port}`;

    // Check if dashboard is reachable
    try {
      await checkDashboard(host === "0.0.0.0" ? "localhost" : host, port);
    } catch {
      console.error(chalk.red(`\n  Dashboard not reachable at ${url}`));
      console.error(chalk.gray("  Is the gateway running with dashboard enabled?"));
      console.error(chalk.gray("  Start with: agentgateway start -c gateway.yaml\n"));
      process.exit(1);
    }

    console.log(chalk.bold("\n  agentgateway dashboard"));
    console.log(chalk.gray(`  URL: ${chalk.blue(url)}\n`));

    if (options.open !== false) {
      openBrowser(url);
      console.log(chalk.gray("  Opening in browser...\n"));
    }
  });

function checkDashboard(host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://${host}:${port}/`, (res) => {
      res.resume(); // drain the response
      if (res.statusCode === 200) {
        resolve();
      } else {
        reject(new Error(`HTTP ${res.statusCode}`));
      }
    });

    req.on("error", reject);
    req.setTimeout(3000, () => {
      req.destroy(new Error("Connection timed out"));
    });
  });
}

function openBrowser(url: string): void {
  const os = platform();
  let command: string;

  switch (os) {
    case "darwin":
      command = `open "${url}"`;
      break;
    case "win32":
      command = `start "" "${url}"`;
      break;
    default:
      command = `xdg-open "${url}"`;
      break;
  }

  exec(command, (err) => {
    if (err) {
      console.log(chalk.gray(`  Could not open browser automatically.`));
      console.log(chalk.gray(`  Open manually: ${url}\n`));
    }
  });
}
