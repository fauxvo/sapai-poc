import { createFileRoute } from '@tanstack/react-router';
import { DashboardHome } from '../features/agent/components/DashboardHome';

export const Route = createFileRoute('/')({
  component: DashboardHome,
});
