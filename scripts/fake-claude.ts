import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

interface Connection {
  readonly on: (event: string, listener: (chunk: string) => void) => unknown;
  readonly setEncoding: (encoding: "utf8") => unknown;
}

const FIRST_ARGUMENT = 2;
const STDIN = 0;
const NOTHING = 0;
const NEXT = 1;
const FAILED = 1;
const JOB_ID_LENGTH = 8;
const POLL_MILLIS = 10;
const START_MILLIS = 50;

const [folder = "", ...words] = process.argv.slice(FIRST_ARGUMENT);
const resumed = words.indexOf("--resume") + NEXT;
const sessionId = words[resumed] ?? "";
const flags = words.slice(resumed + NEXT);
const job = path.join(folder, "jobs", sessionId.slice(NOTHING, JOB_ID_LENGTH));
const sessions = path.join(folder, "sessions");
const socket = path.join(folder, `${String(process.pid)}.sock`);

function log(line: unknown): void {
  appendFileSync(path.join(folder, "claude.log"), `${JSON.stringify(line)}\n`);
}

function isMarked(name: string): boolean {
  return existsSync(path.join(folder, name));
}

function isAlive(sessionFile: string): boolean {
  try {
    return process.kill(Number(path.basename(sessionFile, ".json")), NOTHING);
  } catch {
    return false;
  }
}

function writeSession(turn: Readonly<Record<string, unknown>>): void {
  const shared = { cwd: process.cwd(), kind: "bg", messagingSocketPath: socket, peerProtocol: 1 };
  const session = { ...shared, jobId: sessionId, pid: process.pid, sessionId, ...turn };
  writeFileSync(path.join(sessions, `${String(process.pid)}.json`), JSON.stringify(session));
}

async function untilMarked(name: string): Promise<void> {
  if (existsSync(sessions) && !isMarked(name)) {
    await sleep(POLL_MILLIS);
    await untilMarked(name);
  }
}

function listen(): void {
  const server = createServer((connection: Connection) => {
    connection.setEncoding("utf8");
    connection.on("data", (line) => {
      log({ event: "live", line });
    });
  });
  server.listen(socket);
  server.unref();
}

async function takeTurn(): Promise<void> {
  writeSession({ status: "idle" });
  await sleep(START_MILLIS);
  if (isMarked("slow")) {
    await untilMarked("prompt");
  }
  writeSession({ promptedAt: 1, status: "busy" });
  log({ event: "turn", pid: process.pid });
  await untilMarked("end-turn");
  writeSession({ promptedAt: 1, status: "shell" });
}

async function finishJob(): Promise<void> {
  await untilMarked("finish-job");
  log({ event: "job-finished", pid: process.pid });
  await untilMarked("stop");
  rmSync(path.join(sessions, `${String(process.pid)}.json`), { force: true });
  process.kill(process.pid);
}

async function goDeaf(): Promise<void> {
  await untilMarked("deaf");
  rmSync(socket);
  log({ event: "deaf" });
}

async function runSession(): Promise<void> {
  listen();
  await takeTurn();
  await Promise.all([goDeaf(), finishJob()]);
}

function refuseFolder(): void {
  process.stderr.write(
    `Workspace not trusted. Run \`claude\` in ${process.cwd()} once and accept the trust prompt, then retry.\n`,
  );
  process.exitCode = FAILED;
}

function goToBackground(): void {
  mkdirSync(job, { recursive: true });
  writeFileSync(path.join(job, "state.json"), JSON.stringify({ sessionId }));
  const session = [import.meta.filename, folder, "--session", "--resume", sessionId];
  const started = spawn(process.execPath, session, { detached: true, stdio: "ignore" });
  appendFileSync(path.join(folder, "pids"), `${String(started.pid)}\n`);
  started.unref();
  process.stdout.write(`backgrounded · ${sessionId}\n`);
}

function startSession(): void {
  const prompt = readFileSync(STDIN, "utf8");
  log({ environment: execFileSync("env", { encoding: "utf8" }), event: "start", flags, prompt });
  const refused = isMarked("copies") || (existsSync(job) && flags.length > NOTHING);
  if (refused || readdirSync(sessions).some((name) => isAlive(name))) {
    process.stdout.write("note: this started a copy as 0aad7dd5.\n");
    return;
  }
  goToBackground();
}

if (words.includes("--session")) {
  await runSession();
} else if (isMarked("broken")) {
  process.exitCode = FAILED;
} else if (isMarked("untrusted")) {
  refuseFolder();
} else {
  startSession();
}
