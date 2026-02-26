#!/usr/bin/env node

import { Command } from "commander";
import { startCommand } from "./commands/start.js";
import { statusCommand } from "./commands/status.js";
import { logsCommand } from "./commands/logs.js";
import { pauseCommand } from "./commands/pause.js";
import { budgetCommand } from "./commands/budget.js";
import { dashboardCommand } from "./commands/dashboard.js";

const program = new Command();

program
  .name("agentgateway")
  .description("nginx for AI agents -- manage your AI agent fleet")
  .version("0.1.0");

program.addCommand(startCommand);
program.addCommand(statusCommand);
program.addCommand(logsCommand);
program.addCommand(pauseCommand);
program.addCommand(budgetCommand);
program.addCommand(dashboardCommand);

program.parse(process.argv);
