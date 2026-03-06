// Re-export pipeline types from shared
export type {
  PipelineRunStatus,
  PipelineStageStatus,
  PipelineStageName,
  RunMode,
  PipelineRunCostEstimate,
  PipelineProgressItem,
  PipelineRun,
  PipelineStageRecord,
  RunWithStages,
  CreateRunRequest,
} from '@sapai-poc/shared';

// Dashboard-only aliases for backward compatibility
export type PipelineStage = import('@sapai-poc/shared').PipelineStageName;

// Dashboard-local types used by PipelineProgress component
// These have richer fields than the shared PipelineProgressItem

export interface CostEstimate {
  inputTokens: number;
  outputTokens: number;
  totalCost: number;
  model: string;
}

export interface StageDetail {
  stage: import('@sapai-poc/shared').PipelineStageName;
  startedDetail?: string;
  completedDetail?: string;
  costEstimate?: CostEstimate;
}

export type { FieldConfidence as ParseFieldConfidence } from '@sapai-poc/shared';

export interface ProgressItem {
  item: string;
  detail: string;
  status: 'running' | 'done' | 'failed';
  entityType?: string;
  matchType?: string;
  confidence?: import('@sapai-poc/shared').ResolutionConfidence;
  originalValue?: string;
  resolvedValue?: string;
  metadata?: Record<string, unknown>;
  parseConfidence?: import('@sapai-poc/shared').FieldConfidence;
  candidates?: Array<{
    resolvedValue: string;
    resolvedLabel: string;
    confidence: string;
    matchType?: string;
    metadata?: Record<string, unknown>;
  }>;
  corroboration?: import('@sapai-poc/shared').CorroborationResult;
}
