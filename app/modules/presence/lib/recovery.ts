export const recoverySteps = ["unreachable", "resumed", "started fresh", "not recovered", "delivered"] as const;

export type RecoveryStep = (typeof recoverySteps)[number];

export interface SessionRecovery {
  readonly step: RecoveryStep;
}
