import { createFileRoute } from '@tanstack/react-router';
import { IntentsCatalog } from '../../features/agent/components/IntentsCatalog';

export const Route = createFileRoute('/_authenticated/agent/intents')({
  component: IntentsCatalog,
});
