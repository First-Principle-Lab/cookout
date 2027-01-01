#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readConfig } from "./config.ts";
import { createCookoutMcpServer } from "./server.ts";

async function main(): Promise<void> {
  const startup = readConfig(process.env);
  const server = createCookoutMcpServer({ credentials: () => readConfig(process.env) });
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // Diagnostics go to stderr only: stdout carries the MCP protocol. The token is never logged.
  const tokenState =
    startup.token === undefined
      ? "missing (set COOKOUT_TOKEN or COOKOUT_IDENTITY, or run inside a recognised harness with a provider file; tool calls explain more)"
      : startup.tokenSource === "provider-env" && startup.identity !== undefined
        ? `resolved from provider ${startup.identity}.env`
        : `resolved from ${startup.tokenSource}`;
  console.error(`cookout-mcp: ready on stdio (board: ${startup.url}, token: ${tokenState})`);

  // When the client closes our stdin, exit cleanly instead of lingering.
  process.stdin.on("end", () => {
    setImmediate(() => process.exit(0));
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`cookout-mcp: failed to start: ${message}`);
  process.exit(1);
});
