import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import jsonContent from 'stoker/openapi/helpers/json-content';
import { PipelineRunStore } from '../../services/agent/PipelineRunStore.js';
import { sapErrorResponses } from '../../schemas/error.js';

const store = new PipelineRunStore();

const statsRoute = createRoute({
  tags: ['Agent'],
  method: 'get',
  path: '/stats',
  responses: {
    ...sapErrorResponses,
    [HttpStatusCodes.OK]: jsonContent(
      z.object({
        success: z.literal(true),
        data: z.object({
          totalRuns: z.number(),
          completedRuns: z.number(),
          failedRuns: z.number(),
          successRate: z.number(),
          avgDurationMs: z.number(),
          totalTokens: z.number(),
          totalCost: z.number(),
          runsByDay: z.array(
            z.object({
              date: z.string(),
              completed: z.number(),
              failed: z.number(),
              total: z.number(),
            }),
          ),
          intentUsage: z.array(
            z.object({
              intentId: z.string(),
              count: z.number(),
            }),
          ),
          stagePerformance: z.array(
            z.object({
              stage: z.string(),
              avgDurationMs: z.number(),
              failCount: z.number(),
            }),
          ),
          recentFailures: z.array(
            z.object({
              runId: z.string(),
              error: z.string(),
              stage: z.string(),
              createdAt: z.string(),
            }),
          ),
        }),
      }),
      'Dashboard statistics',
    ),
  },
});

export const statsApp = new OpenAPIHono();

statsApp.openapi(statsRoute, async (c) => {
  const stats = await store.getStats();
  return c.json({ success: true as const, data: stats }, HttpStatusCodes.OK);
});
