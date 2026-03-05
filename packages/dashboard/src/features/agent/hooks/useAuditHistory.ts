import { useQuery } from '@tanstack/react-query';
import { getAuditHistory } from '../api';
import { useAuthToken } from './useAuthToken';

export function useAuditHistory(params?: {
  conversationId?: string;
  runId?: string;
  phase?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
  offset?: number;
}) {
  const getToken = useAuthToken();
  return useQuery({
    queryKey: ['auditHistory', params],
    queryFn: async () => {
      const token = await getToken();
      return getAuditHistory(params, token);
    },
  });
}
