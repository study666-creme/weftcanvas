-- Agent run 的冻结字段补齐：skillIds（本轮启用的技能清单）与 executionPermission
-- （用户设置的执行权限档）在提交时已冻结进 run，但 Postgres 存储层此前从未落库——
-- getRun 读回时被契约默认值吞掉，技能静默清空、权限档永远回落 request_approval。
-- 存量 run 的 skillIds 已无法追回（执行早已结束），统一按空清单处理；权限档按
-- 提交时的语义兜底为 request_approval（旧 run 都是在该默认档下完成的）。
ALTER TABLE canvas_agent_runs
  ADD COLUMN IF NOT EXISTS skill_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS execution_permission TEXT NOT NULL DEFAULT 'request_approval';

ALTER TABLE canvas_agent_runs
  DROP CONSTRAINT IF EXISTS canvas_agent_runs_execution_permission;

ALTER TABLE canvas_agent_runs
  ADD CONSTRAINT canvas_agent_runs_execution_permission
    CHECK (execution_permission IN ('read_only', 'request_approval', 'auto')),
  ADD CONSTRAINT canvas_agent_runs_skill_ids_array
    CHECK (jsonb_typeof(skill_ids) = 'array');
