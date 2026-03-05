import { eq, desc, and, lt, isNull, inArray, sql, gte } from 'drizzle-orm';
import { db as defaultDb, type DB } from '../../db/index.js';
import { pipelineRuns, pipelineStages, auditLog } from '../../db/schema.js';
import { createLogger } from '../../utils/logger.js';
import type {
  DashboardStats,
  PipelineRun,
  PipelineStageRecord,
  PipelineProgressItem,
  PipelineRunCostEstimate,
  PipelineStageName,
  PipelineRunStatus,
  PipelineStageStatus,
  RunMode,
  RunWithStages,
} from '@sapai/shared';

const log = createLogger('PipelineRunStore');

const STAGE_ORDER: PipelineStageName[] = [
  'decomposing',
  'parsing',
  'validating',
  'resolving',
  'guarding',
  'planning',
  'executing',
];

export class PipelineRunStore {
  constructor(private readonly db: DB = defaultDb) {}

  async createRun(params: {
    inputMessage: string;
    name?: string;
    mode?: RunMode;
    conversationId?: string;
    userId?: string;
  }): Promise<RunWithStages> {
    const now = new Date().toISOString();
    const runId = crypto.randomUUID();
    const mode = params.mode ?? 'auto';

    log.debug('createRun', { runId, mode });

    const stageRows: Array<{
      id: string;
      runId: string;
      stage: string;
      status: string;
      order: number;
      startedAt: string | null;
      completedAt: string | null;
      durationMs: number | null;
      detail: string | null;
      input: string | null;
      output: string | null;
      progressItems: string | null;
      error: string | null;
      costEstimate: string | null;
    }> = STAGE_ORDER.map((stage, i) => ({
      id: crypto.randomUUID(),
      runId,
      stage,
      status: 'pending',
      order: i,
      startedAt: null,
      completedAt: null,
      durationMs: null,
      detail: null,
      input: null,
      output: null,
      progressItems: null,
      error: null,
      costEstimate: null,
    }));

    // bun-sqlite transactions are synchronous, but await defensively
    await this.db.transaction((tx) => {
      tx.insert(pipelineRuns)
        .values({
          id: runId,
          name: params.name ?? null,
          conversationId: params.conversationId ?? null,
          inputMessage: params.inputMessage,
          status: 'running',
          mode,
          currentStage: null,
          result: null,
          error: null,
          userId: params.userId ?? null,
          startedAt: now,
          completedAt: null,
          createdAt: now,
          durationMs: null,
        })
        .run();

      for (const stageRow of stageRows) {
        tx.insert(pipelineStages).values(stageRow).run();
      }
    });

    log.info('Run created', { runId, stages: stageRows.length });

    const run = this.toRun({
      id: runId,
      name: params.name ?? null,
      conversationId: params.conversationId ?? null,
      inputMessage: params.inputMessage,
      status: 'running',
      mode,
      currentStage: null,
      result: null,
      error: null,
      userId: params.userId ?? null,
      startedAt: now,
      completedAt: null,
      createdAt: now,
      durationMs: null,
    });

    const stages = stageRows.map((r) =>
      this.toStage(r as typeof pipelineStages.$inferSelect),
    );

    return { run, stages };
  }

  async getById(id: string): Promise<PipelineRun | undefined> {
    log.debug('getById', { id });
    const rows = await this.db
      .select()
      .from(pipelineRuns)
      .where(eq(pipelineRuns.id, id))
      .limit(1);

    if (rows.length === 0) return undefined;
    return this.toRun(rows[0]);
  }

  async getRunWithStages(id: string): Promise<RunWithStages | undefined> {
    log.debug('getRunWithStages', { id });
    const runRows = await this.db
      .select()
      .from(pipelineRuns)
      .where(eq(pipelineRuns.id, id))
      .limit(1);

    if (runRows.length === 0) return undefined;

    const stageRows = await this.db
      .select()
      .from(pipelineStages)
      .where(eq(pipelineStages.runId, id))
      .orderBy(pipelineStages.order);

    return {
      run: this.toRun(runRows[0]),
      stages: stageRows.map((r) => this.toStage(r)),
    };
  }

  async listRuns(filters?: {
    status?: PipelineRunStatus;
    userId?: string;
    limit?: number;
    offset?: number;
  }): Promise<PipelineRun[]> {
    log.debug('listRuns', { filters });
    const conditions = [];
    if (filters?.status)
      conditions.push(eq(pipelineRuns.status, filters.status));
    if (filters?.userId)
      conditions.push(eq(pipelineRuns.userId, filters.userId));
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const rows = await this.db
      .select()
      .from(pipelineRuns)
      .where(whereClause)
      .orderBy(desc(pipelineRuns.createdAt))
      .limit(filters?.limit ?? 50)
      .offset(filters?.offset ?? 0);

    return rows.map((r) => this.toRun(r));
  }

  async updateRun(
    id: string,
    updates: Partial<{
      name: string | null;
      status: PipelineRunStatus;
      currentStage: PipelineStageName | null;
      result: unknown;
      error: string | null;
      completedAt: string | null;
      durationMs: number | null;
      conversationId: string | null;
    }>,
  ): Promise<void> {
    log.debug('updateRun', { id, updates: Object.keys(updates) });
    const setValues: Record<string, unknown> = {};
    if (updates.name !== undefined) setValues.name = updates.name;
    if (updates.status !== undefined) setValues.status = updates.status;
    if (updates.currentStage !== undefined)
      setValues.currentStage = updates.currentStage;
    if (updates.result !== undefined)
      setValues.result =
        updates.result != null ? JSON.stringify(updates.result) : null;
    if (updates.error !== undefined) setValues.error = updates.error;
    if (updates.completedAt !== undefined)
      setValues.completedAt = updates.completedAt;
    if (updates.durationMs !== undefined)
      setValues.durationMs = updates.durationMs;
    if (updates.conversationId !== undefined)
      setValues.conversationId = updates.conversationId;

    if (Object.keys(setValues).length === 0) return;

    await this.db
      .update(pipelineRuns)
      .set(setValues)
      .where(eq(pipelineRuns.id, id));
  }

  async updateStage(
    stageId: string,
    updates: Partial<{
      status: PipelineStageStatus;
      startedAt: string | null;
      completedAt: string | null;
      durationMs: number | null;
      detail: string | null;
      input: unknown;
      output: unknown;
      progressItems: PipelineProgressItem[];
      error: string | null;
      costEstimate: PipelineRunCostEstimate | null;
    }>,
  ): Promise<void> {
    log.debug('updateStage', { stageId, updates: Object.keys(updates) });
    const setValues: Record<string, unknown> = {};
    if (updates.status !== undefined) setValues.status = updates.status;
    if (updates.startedAt !== undefined)
      setValues.startedAt = updates.startedAt;
    if (updates.completedAt !== undefined)
      setValues.completedAt = updates.completedAt;
    if (updates.durationMs !== undefined)
      setValues.durationMs = updates.durationMs;
    if (updates.detail !== undefined) setValues.detail = updates.detail;
    if (updates.input !== undefined)
      setValues.input =
        updates.input != null ? JSON.stringify(updates.input) : null;
    if (updates.output !== undefined)
      setValues.output =
        updates.output != null ? JSON.stringify(updates.output) : null;
    if (updates.progressItems !== undefined)
      setValues.progressItems =
        updates.progressItems != null
          ? JSON.stringify(updates.progressItems)
          : null;
    if (updates.error !== undefined) setValues.error = updates.error;
    if (updates.costEstimate !== undefined)
      setValues.costEstimate =
        updates.costEstimate != null
          ? JSON.stringify(updates.costEstimate)
          : null;

    if (Object.keys(setValues).length === 0) return;

    await this.db
      .update(pipelineStages)
      .set(setValues)
      .where(eq(pipelineStages.id, stageId));
  }

  async appendProgressItem(
    stageId: string,
    item: PipelineProgressItem,
  ): Promise<void> {
    log.debug('appendProgressItem', { stageId, item: item.item });
    // bun-sqlite transactions are synchronous, but await defensively
    await this.db.transaction((tx) => {
      const rows = tx
        .select({ progressItems: pipelineStages.progressItems })
        .from(pipelineStages)
        .where(eq(pipelineStages.id, stageId))
        .limit(1)
        .all();

      if (rows.length === 0) return;

      const existing: PipelineProgressItem[] = rows[0].progressItems
        ? JSON.parse(rows[0].progressItems)
        : [];

      // Upsert: replace if same item key, else append
      const idx = existing.findIndex((e) => e.item === item.item);
      if (idx >= 0) {
        existing[idx] = item;
      } else {
        existing.push(item);
      }

      tx.update(pipelineStages)
        .set({ progressItems: JSON.stringify(existing) })
        .where(eq(pipelineStages.id, stageId))
        .run();
    });
  }

  async deleteRun(id: string): Promise<void> {
    log.debug('deleteRun', { id });
    await this.db.delete(pipelineRuns).where(eq(pipelineRuns.id, id));
  }

  async getStage(
    runId: string,
    stageName: PipelineStageName,
  ): Promise<PipelineStageRecord | undefined> {
    log.debug('getStage', { runId, stageName });
    const rows = await this.db
      .select()
      .from(pipelineStages)
      .where(
        and(
          eq(pipelineStages.runId, runId),
          eq(pipelineStages.stage, stageName),
        ),
      )
      .limit(1);

    if (rows.length === 0) return undefined;
    return this.toStage(rows[0]);
  }

  async findStaleRuns(olderThanMs: number): Promise<PipelineRun[]> {
    const cutoff = new Date(Date.now() - olderThanMs).toISOString();
    log.debug('findStaleRuns', { cutoff });

    const activeStatuses: string[] = [
      'running',
      'awaiting_approval',
      'paused_at_decomposing',
      'paused_at_parsing',
      'paused_at_validating',
      'paused_at_resolving',
      'paused_at_guarding',
      'paused_at_planning',
      'paused_at_executing',
    ];

    const staleRows = await this.db
      .select()
      .from(pipelineRuns)
      .where(
        and(
          lt(pipelineRuns.startedAt, cutoff),
          inArray(pipelineRuns.status, activeStatuses),
          isNull(pipelineRuns.completedAt),
        ),
      );

    return staleRows.map((r) => this.toRun(r));
  }

  async getStats(): Promise<DashboardStats> {
    // KPI aggregates from pipeline_runs
    const runStats = this.db
      .select({
        totalRuns: sql<number>`count(*)`,
        completedRuns:
          sql<number>`sum(case when ${pipelineRuns.status} = 'completed' then 1 else 0 end)`,
        failedRuns:
          sql<number>`sum(case when ${pipelineRuns.status} = 'failed' then 1 else 0 end)`,
        avgDurationMs:
          sql<number>`avg(case when ${pipelineRuns.durationMs} is not null then ${pipelineRuns.durationMs} end)`,
      })
      .from(pipelineRuns)
      .get();

    const totalRuns = runStats?.totalRuns ?? 0;
    const completedRuns = runStats?.completedRuns ?? 0;
    const failedRuns = runStats?.failedRuns ?? 0;
    const avgDurationMs = Math.round(runStats?.avgDurationMs ?? 0);
    const successRate =
      totalRuns > 0 ? Math.round((completedRuns / totalRuns) * 100) : 0;

    // Token/cost sums from audit_log
    const tokenStats = this.db
      .select({
        totalInputTokens: sql<number>`coalesce(sum(${auditLog.inputTokens}), 0)`,
        totalOutputTokens:
          sql<number>`coalesce(sum(${auditLog.outputTokens}), 0)`,
        totalCost: sql<number>`coalesce(sum(${auditLog.estimatedCost}), 0)`,
      })
      .from(auditLog)
      .get();

    const totalTokens =
      (tokenStats?.totalInputTokens ?? 0) +
      (tokenStats?.totalOutputTokens ?? 0);
    const totalCost = tokenStats?.totalCost ?? 0;

    // Runs by day (last 14 days)
    const fourteenDaysAgo = new Date(
      Date.now() - 14 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const runsByDayRows = this.db
      .select({
        date: sql<string>`date(${pipelineRuns.createdAt})`,
        completed:
          sql<number>`sum(case when ${pipelineRuns.status} = 'completed' then 1 else 0 end)`,
        failed:
          sql<number>`sum(case when ${pipelineRuns.status} = 'failed' then 1 else 0 end)`,
        total: sql<number>`count(*)`,
      })
      .from(pipelineRuns)
      .where(gte(pipelineRuns.createdAt, fourteenDaysAgo))
      .groupBy(sql`date(${pipelineRuns.createdAt})`)
      .orderBy(sql`date(${pipelineRuns.createdAt})`)
      .all();

    const runsByDay = runsByDayRows.map((r) => ({
      date: r.date,
      completed: r.completed ?? 0,
      failed: r.failed ?? 0,
      total: r.total ?? 0,
    }));

    // Intent usage from audit_log parse phase
    // TODO: migrate to a dedicated intent_usage table for O(1) aggregation
    const intentRows = this.db
      .select({
        output: auditLog.output,
      })
      .from(auditLog)
      .where(eq(auditLog.phase, 'parse'))
      .orderBy(desc(auditLog.createdAt))
      .limit(1000)
      .all();

    const intentCounts = new Map<string, number>();
    for (const row of intentRows) {
      if (!row.output) continue;
      try {
        const parsed = JSON.parse(row.output) as {
          intents?: Array<{ intentId: string }>;
        };
        if (parsed.intents) {
          for (const intent of parsed.intents) {
            intentCounts.set(
              intent.intentId,
              (intentCounts.get(intent.intentId) ?? 0) + 1,
            );
          }
        }
      } catch {
        // skip malformed output
      }
    }
    const intentUsage = Array.from(intentCounts.entries())
      .map(([intentId, count]) => ({ intentId, count }))
      .sort((a, b) => b.count - a.count);

    // Stage performance
    const stageRows = this.db
      .select({
        stage: pipelineStages.stage,
        avgDurationMs:
          sql<number>`avg(case when ${pipelineStages.durationMs} is not null then ${pipelineStages.durationMs} end)`,
        failCount:
          sql<number>`sum(case when ${pipelineStages.status} = 'failed' then 1 else 0 end)`,
      })
      .from(pipelineStages)
      .groupBy(pipelineStages.stage)
      .orderBy(sql`min(${pipelineStages.order})`)
      .all();

    const stagePerformance = stageRows.map((r) => ({
      stage: r.stage,
      avgDurationMs: Math.round(r.avgDurationMs ?? 0),
      failCount: r.failCount ?? 0,
    }));

    // Recent failures (last 5)
    const failedStages = this.db
      .select({
        runId: pipelineStages.runId,
        error: pipelineStages.error,
        stage: pipelineStages.stage,
        completedAt: pipelineStages.completedAt,
      })
      .from(pipelineStages)
      .where(eq(pipelineStages.status, 'failed'))
      .orderBy(desc(pipelineStages.completedAt))
      .limit(5)
      .all();

    const recentFailures = failedStages.map((r) => ({
      runId: r.runId,
      error: r.error ?? 'Unknown error',
      stage: r.stage,
      createdAt: r.completedAt ?? '',
    }));

    return {
      totalRuns,
      completedRuns,
      failedRuns,
      successRate,
      avgDurationMs,
      totalTokens,
      totalCost,
      runsByDay,
      intentUsage,
      stagePerformance,
      recentFailures,
    };
  }

  private toRun(row: typeof pipelineRuns.$inferSelect): PipelineRun {
    return {
      id: row.id,
      name: row.name,
      conversationId: row.conversationId,
      inputMessage: row.inputMessage,
      status: row.status as PipelineRun['status'],
      mode: row.mode as PipelineRun['mode'],
      currentStage: row.currentStage as PipelineRun['currentStage'],
      result: row.result ? JSON.parse(row.result) : null,
      error: row.error,
      userId: row.userId,
      startedAt: row.startedAt,
      completedAt: row.completedAt,
      createdAt: row.createdAt,
      durationMs: row.durationMs,
    };
  }

  private toStage(
    row: typeof pipelineStages.$inferSelect,
  ): PipelineStageRecord {
    return {
      id: row.id,
      runId: row.runId,
      stage: row.stage as PipelineStageRecord['stage'],
      status: row.status as PipelineStageRecord['status'],
      startedAt: row.startedAt,
      completedAt: row.completedAt,
      durationMs: row.durationMs,
      detail: row.detail,
      input: row.input ? JSON.parse(row.input) : null,
      output: row.output ? JSON.parse(row.output) : null,
      progressItems: row.progressItems ? JSON.parse(row.progressItems) : [],
      error: row.error,
      costEstimate: row.costEstimate ? JSON.parse(row.costEstimate) : null,
      order: row.order,
    };
  }
}
