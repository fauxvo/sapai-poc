import type { useAppAuth } from './auth';

export interface RouterContext {
  auth: ReturnType<typeof useAppAuth>;
}
