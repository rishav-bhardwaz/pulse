#!/usr/bin/env node
import { main } from "@riszzav/pulse-budgets";

process.exitCode = await main(process.argv.slice(2));
