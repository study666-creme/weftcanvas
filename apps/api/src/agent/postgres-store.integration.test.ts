import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  AGENT_CANVAS_CONTEXT_SCHEMA_VERSION,
  agentCanvasContextSchema,
  agentMessageSchema,
  agentRunSchema,
} from "@weftcanvas/contracts";

import { runMigrations } from "../database/migrate.js";
import { PostgresAgentStore } from "./postgres-store.js";
import type { AgentConversationRecord, AgentRunRecord } from "./types.js";

const databaseUrl = process.env.CANVAS_TEST_DATABASE_URL;
if (databaseUrl && !new URL(databaseUrl).pathname.toLowerCase().includes("test")) {
  throw new Error("CANVAS_TEST_DATABASE_URL must name a dedicated database containing 'test'");
}

const NOW = "2026-11-30T03:00:00.000Z";
const OWNER_ID = "3c333333-3333-4333-8333-333333333301";
const CONVERSATION_ID = "3c333333-3333-4333-8333-333333333302";
const USER_MESSAGE_ID = "3c333333-3333-4333-8333-333333333303";
const RUN_ID = "3c333333-3333-4333-8333-333333333304";
const SKILL_A = "3c333333-3333-4333-8333-333333333305";
const SKILL_B = "3c333333-3333-4333-8333-333333333306";

// 回归测试：run 的冻结字段（skillIds / executionPermission）必须经 Postgres 落库并
// 原样读回。此前存储层从不写这两列，execute() 按 getRun 的空清单执行——技能在
// 生产上静默失效、权限档永远回落 request_approval，而 memory store 的单测全绿。
describe.skipIf(!databaseUrl)("PostgreSQL agent store run freeze fields", () => {
  let pool: Pool;
  let store: PostgresAgentStore;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    await runMigrations(pool);
    await runMigrations(pool);
    store = new PostgresAgentStore(pool);
  });

  beforeEach(async () => {
    await pool.query(
      "TRUNCATE canvas_agent_messages, canvas_agent_runs, canvas_agent_conversations, canvas_cloud_principals CASCADE",
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("persists and returns the frozen skillIds and executionPermission of a run", async () => {
    await store.createConversation(conversation());
    await store.createRun({
      conversation: conversation(),
      userMessage,
      run: runRun({ skillIds: [SKILL_A, SKILL_B], executionPermission: "auto" }),
      suggestedTitle: "新对话",
    });

    const frozen = await store.getRun(OWNER_ID, RUN_ID);
    expect(frozen).not.toBeNull();
    expect(frozen?.skillIds).toEqual([SKILL_A, SKILL_B]);
    expect(frozen?.executionPermission).toBe("auto");
  });

  it("round-trips legacy defaults when the fields are absent", async () => {
    await store.createConversation(conversation());
    await store.createRun({
      conversation: conversation(),
      userMessage,
      run: runRun({ skillIds: [], executionPermission: "request_approval" }),
      suggestedTitle: "新对话",
    });

    const frozen = await store.getRun(OWNER_ID, RUN_ID);
    expect(frozen?.skillIds).toEqual([]);
    expect(frozen?.executionPermission).toBe("request_approval");
  });

  it("keeps the idempotent duplicate-run path reading the stored freeze fields", async () => {
    await store.createConversation(conversation());
    const run = runRun({ skillIds: [SKILL_A], executionPermission: "read_only" });
    const first = await store.createRun({
      conversation: conversation(),
      userMessage,
      run,
      suggestedTitle: "新对话",
    });
    const duplicate = await store.createRun({
      conversation: conversation(),
      userMessage,
      run: { ...run, id: "3c333333-3333-4333-8333-333333333307" },
      suggestedTitle: "新对话",
    });

    expect(first.created).toBe(true);
    expect(duplicate.created).toBe(false);
    expect(duplicate.run.skillIds).toEqual([SKILL_A]);
    expect(duplicate.run.executionPermission).toBe("read_only");
  });
});

const canvasContext = agentCanvasContextSchema.parse({
  schemaVersion: AGENT_CANVAS_CONTEXT_SCHEMA_VERSION,
  contextRevision: "ctx-rev-integration-1",
  projectId: "proj-integration-1",
  projectName: "集成测试画布",
  nodeCount: 0,
  edgeCount: 0,
  groupCount: 0,
  omittedNodeCount: 0,
  omittedEdgeCount: 0,
  nodes: [],
  edges: [],
  groups: [],
});

function conversation(): AgentConversationRecord {
  return {
    schemaVersion: 1,
    id: CONVERSATION_ID,
    ownerId: OWNER_ID,
    projectId: "proj-integration-1",
    title: "新对话",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

const userMessage = agentMessageSchema.parse({
  schemaVersion: 1,
  id: USER_MESSAGE_ID,
  conversationId: CONVERSATION_ID,
  role: "user",
  content: "按启用的技能改写提示词",
  attachments: [],
  createdAt: NOW,
});

function runRun(overrides: {
  skillIds: string[];
  executionPermission: AgentRunRecord["executionPermission"];
}): AgentRunRecord {
  return {
    ...agentRunSchema.parse({
      schemaVersion: 1,
      id: RUN_ID,
      conversationId: CONVERSATION_ID,
      userMessageId: USER_MESSAGE_ID,
      assistantMessageId: null,
      modelId: null,
      status: "queued",
      actions: [],
      executionMode: "none",
      executionPermission: overrides.executionPermission,
      skillIds: overrides.skillIds,
      proposal: null,
      proposalStatus: null,
      contextRevision: canvasContext.contextRevision,
      receipt: null,
      error: null,
      createdAt: NOW,
      startedAt: null,
      completedAt: null,
    }),
    ownerId: OWNER_ID,
    idempotencyKey: "idem-integration-1",
    canvasContext,
  };
}
