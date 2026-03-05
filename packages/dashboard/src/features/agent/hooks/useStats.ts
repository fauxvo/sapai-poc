import { useQuery } from '@tanstack/react-query';
import { getStats } from '../api';
import { useAuthToken } from './useAuthToken';

export function useStats() {
  const getToken = useAuthToken();
  return useQuery({
    queryKey: ['dashboardStats'],
    queryFn: async () => {
      const token = await getToken();
      return getStats(token);
    },
    refetchInterval: 30_000, // refresh every 30s
  });
}
