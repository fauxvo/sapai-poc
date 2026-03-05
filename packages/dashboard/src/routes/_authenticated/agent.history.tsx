import { createFileRoute } from '@tanstack/react-router';
import { AuditLog } from '../../features/agent/components/AuditLog';

export const Route = createFileRoute('/_authenticated/agent/history')({
  validateSearch: (search: Record<string, unknown>) => ({
    runId: typeof search.runId === 'string' ? search.runId : undefined,
  }),
  component: AuditLog,
});
