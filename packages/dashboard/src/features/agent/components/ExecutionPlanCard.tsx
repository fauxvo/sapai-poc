import {
  ENTITY_TYPE_TO_FIELD,
  FIELD_LABELS,
  type ExecutionPlan,
  type PlannedAction,
} from '@sapai-poc/shared';

interface ExecutionPlanCardProps {
  plan: ExecutionPlan;
  onApprove: (planId: string) => void;
  onReject: (planId: string) => void;
  isLoading?: boolean;
}

export function ExecutionPlanCard({
  plan,
  onApprove,
  onReject,
  isLoading,
}: ExecutionPlanCardProps) {
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
      <div className="mb-2 flex items-center gap-2">
        <span className="text-sm font-medium text-amber-800">
          Plan requires approval
        </span>
      </div>
      <p className="mb-3 text-sm text-gray-700">{plan.summary}</p>

      <div className="mb-3 space-y-2">
        {plan.intents.map((action, i) => (
          <ActionCard key={i} action={action} />
        ))}
      </div>

      <div className="flex gap-2">
        <button
          onClick={() => onApprove(plan.planId)}
          disabled={isLoading}
          className="rounded-md bg-green-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
        >
          {isLoading ? 'Executing...' : 'Approve & Execute'}
        </button>
        <button
          onClick={() => onReject(plan.planId)}
          disabled={isLoading}
          className="rounded-md bg-gray-200 px-4 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-300 disabled:opacity-50"
        >
          Reject
        </button>
      </div>
    </div>
  );
}

function ActionCard({ action }: { action: PlannedAction }) {
  // Resolved entities that represent changes (not context like purchaseOrder)
  const changeEntities = action.resolvedEntities.filter(
    (e) => e.entityType !== 'purchaseOrder',
  );

  // Fields from body not covered by resolved entities
  const coveredFields = new Set<string>();
  for (const entity of changeEntities) {
    const fieldName = entity.entityType
      ? ENTITY_TYPE_TO_FIELD[entity.entityType]
      : null;
    if (fieldName) coveredFields.add(fieldName);
  }

  const extraBodyFields: Array<{ key: string; value: string }> = [];
  if (action.apiCall.body) {
    for (const [k, v] of Object.entries(action.apiCall.body)) {
      if (coveredFields.has(k)) continue;
      // Skip path-param-like fields
      if (k === 'poNumber' || k === 'itemNumber') continue;
      extraBodyFields.push({ key: k, value: String(v) });
    }
  }

  const hasChangeDetails =
    changeEntities.length > 0 || extraBodyFields.length > 0;

  return (
    <div className="rounded border border-gray-200 bg-white px-3 py-2 text-sm">
      <div className="flex items-center gap-2">
        <IntentBadge intentId={action.intentId} />
        <MethodBadge method={action.apiCall.method} />
        <span className="font-mono text-xs text-gray-600">
          {action.apiCall.path}
        </span>
      </div>
      <p className="mt-1 text-gray-600">{action.description}</p>

      {/* Change details from resolved entities */}
      {hasChangeDetails && (
        <div className="mt-2 space-y-1 border-t border-gray-100 pt-2">
          {changeEntities.map((entity) => {
            const fieldLabel = entity.entityType
              ? (FIELD_LABELS[entity.entityType] ?? entity.entityType)
              : 'Field';
            const fromValue = entity.metadata?.currentValue
              ? String(entity.metadata.currentValue)
              : null;
            const description = entity.metadata?.description
              ? String(entity.metadata.description)
              : null;

            return (
              <div
                key={entity.resolvedValue}
                className="flex flex-wrap items-center gap-1.5 text-xs"
              >
                <span className="font-medium text-gray-700">{fieldLabel}:</span>
                {fromValue && (
                  <>
                    <span className="font-mono text-gray-500">{fromValue}</span>
                    <span className="text-gray-300">&rarr;</span>
                  </>
                )}
                <span className="font-mono font-semibold text-gray-800">
                  {entity.resolvedValue}
                </span>
                {description && (
                  <>
                    <span className="text-gray-300">&mdash;</span>
                    <span className="text-gray-500">{description}</span>
                  </>
                )}
              </div>
            );
          })}

          {/* Extra body fields not covered by resolved entities */}
          {extraBodyFields.map(({ key, value }) => (
            <div key={key} className="flex items-center gap-1.5 text-xs">
              <span className="font-medium text-gray-700">
                {FIELD_LABELS[key] ?? key}:
              </span>
              <span className="font-mono text-gray-800">{value}</span>
            </div>
          ))}
        </div>
      )}

      {action.risks.length > 0 && (
        <div className="mt-1">
          {action.risks.map((risk, j) => (
            <span
              key={j}
              className="mr-1 inline-block rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-700"
            >
              {risk}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function IntentBadge({ intentId }: { intentId: string }) {
  return (
    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-600">
      {intentId}
    </span>
  );
}

function MethodBadge({ method }: { method: string }) {
  const colors: Record<string, string> = {
    GET: 'bg-blue-100 text-blue-700',
    POST: 'bg-green-100 text-green-700',
    PATCH: 'bg-amber-100 text-amber-700',
    DELETE: 'bg-red-100 text-red-700',
  };
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-xs font-semibold ${colors[method] ?? 'bg-gray-100 text-gray-700'}`}
    >
      {method}
    </span>
  );
}
