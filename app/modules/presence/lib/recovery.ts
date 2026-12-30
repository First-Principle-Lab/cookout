const runnerRecoveries = ["resumed", "started fresh", "not recovered"] as const;

type RunnerRecovery = (typeof runnerRecoveries)[number];

const recoverySteps = ["unreachable", ...runnerRecoveries, "delivered"] as const;

type RecoveryStep = (typeof recoverySteps)[number];

interface SessionRecovery {
  readonly step: RecoveryStep;
}

const DID: Readonly<Record<RunnerRecovery, string>> = {
  "not recovered": "is unreachable: the runner couldn't recover its session",
  resumed: "was unreachable: the runner stopped its session and resumed it",
  "started fresh": "was unreachable: the runner started it a fresh session",
};

function recoveryText({ agent, recovery }: { readonly agent: string; readonly recovery: RunnerRecovery }): string {
  return `@${agent} ${DID[recovery]}`;
}

export { type RecoveryStep, type RunnerRecovery, type SessionRecovery, recoverySteps, recoveryText, runnerRecoveries };
