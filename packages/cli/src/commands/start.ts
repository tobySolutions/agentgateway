import { Command } from "commander";
import chalk from "chalk";
import { Gateway, AgentRegistry } from "@agentgateway/core";
import { DashboardServer } from "@agentgateway/dashboard";

export const startCommand = new Command("start")
  .description("Start the agentgateway proxy server")
  .option("-c, --config <path>", "Path to gateway.yaml config file", "gateway.yaml")
  .option("-p, --port <number>", "Override gateway port", parseInt)
  .option("--host <host>", "Override gateway host")
  .option("--no-dashboard", "Disable the web dashboard")
  .action(async (options) => {
    console.log(chalk.bold("\n  agentgateway"));
    console.log(chalk.gray("  nginx for AI agents\n"));

    // Validate config file
    const registry = new AgentRegistry();
    let config;

    try {
      config = registry.loadFromFile(options.config);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(chalk.red(`  Error loading config: ${message}`));
      console.error(chalk.gray(`  Looked for: ${options.config}\n`));
      process.exit(1);
    }

    // Validate config
    const errors = registry.validate(config);
    if (errors.length > 0) {
      console.error(chalk.red("  Configuration errors:"));
      for (const error of errors) {
        console.error(chalk.red(`    - ${error}`));
      }
      console.error("");
      process.exit(1);
    }

    // Create and start gateway
    const gatewayPort = options.port ?? config.gateway?.port ?? 8080;
    const gatewayHost = options.host ?? config.gateway?.host ?? "0.0.0.0";

    const gateway = new Gateway({
      config,
      port: gatewayPort,
      host: gatewayHost,
    });

    // Set up event listeners
    gateway.on("started", ({ port, host }) => {
      console.log(chalk.green(`  Gateway listening on ${host}:${port}`));
      console.log("");

      const agentManager = gateway.getAgentManager();
      const agentIds = agentManager.getAgentIds();

      console.log(chalk.gray(`  Agents registered: ${agentIds.length}`));
      for (const id of agentIds) {
        const agentConfig = agentManager.getAgentConfig(id);
        if (agentConfig) {
          console.log(
            chalk.gray(
              `    - ${chalk.white(id)} (${agentConfig.provider}/${agentConfig.model})`,
            ),
          );
        }
      }
      console.log("");
    });

    gateway.on("request", (entry) => {
      const cost = `$${entry.cost.toFixed(6)}`;
      const tokens = `${entry.inputTokens}in/${entry.outputTokens}out`;
      const latency = `${entry.latencyMs}ms`;
      const status = entry.status < 400 ? chalk.green(entry.status) : chalk.red(entry.status);

      console.log(
        chalk.gray(
          `  ${entry.agentId} ${entry.provider}/${entry.model} ${tokens} ${chalk.green(cost)} ${latency} ${status}`,
        ),
      );
    });

    gateway.on("agentPaused", (agentId, reason) => {
      console.log(chalk.yellow(`\n  Agent '${agentId}' paused: ${reason}\n`));
    });

    gateway.on("agentResumed", (agentId) => {
      console.log(chalk.green(`\n  Agent '${agentId}' resumed\n`));
    });

    gateway.on("error", (err) => {
      console.error(chalk.red(`  Error: ${err.message}`));
    });

    try {
      await gateway.start();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(chalk.red(`  Failed to start gateway: ${message}`));
      process.exit(1);
    }

    // Start dashboard if enabled
    if (options.dashboard !== false && config.dashboard) {
      const dashboardPort = config.dashboard.port ?? 4040;
      const dashboardHost = config.dashboard.host ?? "0.0.0.0";

      const dashboard = new DashboardServer({
        port: dashboardPort,
        host: dashboardHost,
        gateway,
      });

      try {
        await dashboard.start();
        console.log(
          chalk.blue(`  Dashboard available at http://localhost:${dashboardPort}\n`),
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(chalk.yellow(`  Dashboard failed to start: ${message}`));
      }
    }

    // Handle graceful shutdown
    const shutdown = async () => {
      console.log(chalk.gray("\n  Shutting down..."));
      await gateway.stop();
      process.exit(0);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });
