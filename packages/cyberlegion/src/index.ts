// cyberlegion — public library façade.
//
// A curated, in-repo API surface for a workspace sibling (cyberfleet) that builds on the
// cyberlegion mechanism as TS code rather than shelling out to the CLI. The CLI (bin) remains the
// contract for SDD, agents, and any external consumer — only a monorepo sibling imports this.
// Keep this narrow and intentional: the domain types + Store seam + the reusable operations, never
// internal helpers.

// ── cyber-mux re-exports (the pane-mechanism package this node depends on one-way) ───────────────
export type { MuxProbe } from 'cyber-mux'
export { probeMultiplexer } from 'cyber-mux'
export { assertDistinctFromPrimary, gitWorktreeAdapter, resolvePrimaryRoot } from 'cyber-mux/worktree'
// ── Activity: what a unit's session is doing now ─────────────────────────────────────────────────
export type { Activity, ActivityRead } from './activity.ts'
export { activityOf, readActivity } from './activity.ts'
export { realizeLaunch } from './agentdef/realize.ts'
// ── Agent definitions ──────────────────────────────────────────────────────────────────────────
export type { AgentDef } from './agentdef/resolve.ts'
export { listAgentDefs, resolveAgentDef } from './agentdef/resolve.ts'
export type { DecommissionInput, DecommissionResult } from './decommission.ts'
export { decommission } from './decommission.ts'
// ── Identity + registry ────────────────────────────────────────────────────────────────────────
export type { Exec, IdContext, PruneOptions, RegisterInput, ReleasedRecord } from './identity.ts'
export {
	bumpLastSeen,
	detectHarness,
	listAgents,
	loadAgent,
	prune,
	realExec,
	register,
	releaseExitedLeases,
	resolveAgent,
	resolveRecipient,
	resolveSelfId,
	touch,
} from './identity.ts'
export { install } from './install.ts'
export { landedWorktrees } from './landed.ts'
// ── Mail ───────────────────────────────────────────────────────────────────────────────────────
export type { InboxItem, InboxQuery, SendInput } from './message.ts'
export { ack, deleteMessage, inbox, peek, resolveBody, send } from './message.ts'
// ── Mux (the pane layer, ADR-0024/ADR-0021 — mechanism is the cyber-mux package) ─────────────────
export { selectSessionAdapter } from './mux-select.ts'
export { type OrphanLease, type OrphanLeaseOptions, releaseOrphanLeases } from './orphan-lease.ts'
// ── AXI output helpers (so a sibling emits the same TOON/next-step contract) ─────────────────────
export type { Format } from './output.ts'
export { emit, fail, nextStep, toonList, toonObject } from './output.ts'
// ── Paths + the hub ────────────────────────────────────────────────────────────────────────────
export type { RootOptions } from './paths.ts'
export { ensureMarker, paths, projectRoot, resolveProjectLocalRoot, resolveRoot } from './paths.ts'
// ── Projects ───────────────────────────────────────────────────────────────────────────────────
export type { ProjectContext, ProjectRecord } from './project.ts'
export { listProjects, registerProject, resolveProject } from './project.ts'
// ── Surfacing + install (hooks) ────────────────────────────────────────────────────────────────
export type { HookEvent } from './runtime/inject-inbox.ts'
export { injectInbox } from './runtime/inject-inbox.ts'
// ── Project services (ownership, resolve-or-start, fencing) ────────────────────────────────────
export type {
	AcquireInput,
	AcquireResult,
	OwnershipErrorCode,
	ServiceContext,
	ServiceHealth,
	ServiceLease,
	ServiceView,
	StartInput,
	StartResult,
} from './service.ts'
export {
	acquireService,
	bindService,
	DEFAULT_RESERVATION_TTL_MS,
	handoffService,
	releaseService,
	resolveService,
	ServiceOwnershipError,
	serviceEndpointId,
	startService,
	verifyOwnership,
	withOwnership,
} from './service.ts'
// ── Session lifecycle (channel) ────────────────────────────────────────────────────────────────
export type { SpawnInput, SpawnResult } from './session.ts'
export { spawn, spawnAndWake } from './session.ts'
// ── Stale units and worktrees: the read-only report behind `unit prune --dry-run` ─────────────────
export type { PullRequestStates, StaleAction, StaleFinding, StaleKind, StaleOptions } from './stale.ts'
export { findStale, ghPullRequestStates } from './stale.ts'
export { FileStore } from './store/file-store.ts'
// ── Domain + the Store seam ────────────────────────────────────────────────────────────────────
export type { AgentRecord, Harness, InboxSnapshot, Message, Store } from './store/store.ts'
export type { AwaitInput, AwaitOutcome } from './wake/await.ts'
export { awaitReply } from './wake/await.ts'
export { watchMail } from './wake/watch.ts'
