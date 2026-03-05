import { useStats } from '../hooks/useStats';
import { useIntents } from '../hooks/useAgent';
import { Link } from '@tanstack/react-router';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatCost(cost?: number): string {
  if (cost == null) return '-';
  if (cost === 0) return '$0.00';
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(2)}`;
}

function KpiCard({
  label,
  value,
  subtitle,
  color,
}: {
  label: string;
  value: string;
  subtitle?: string;
  color?: string;
}) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-5 py-4">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
        {label}
      </p>
      <p className={`mt-1 text-2xl font-bold ${color ?? 'text-gray-900'}`}>
        {value}
      </p>
      {subtitle && (
        <p className="mt-0.5 text-xs text-gray-400">{subtitle}</p>
      )}
    </div>
  );
}

function successRateColor(rate: number): string {
  if (rate >= 90) return 'text-emerald-600';
  if (rate >= 70) return 'text-amber-600';
  return 'text-red-600';
}

const STAGE_LABELS: Record<string, string> = {
  decomposing: 'Decompose',
  parsing: 'Parse',
  validating: 'Validate',
  resolving: 'Resolve',
  guarding: 'Guard',
  planning: 'Plan',
  executing: 'Execute',
};

export function DashboardHome() {
  const { data: stats, isLoading, error } = useStats();
  const { data: intents = [] } = useIntents();

  const intentMap = new Map(intents.map((i) => [i.id, i.name]));

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-sm text-gray-400">Loading dashboard...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-6">
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Failed to load dashboard stats: {error.message}
        </div>
      </div>
    );
  }

  if (!stats) return null;

  // Prepare intent usage data with human-readable names
  const intentData = stats.intentUsage.slice(0, 8).map((u) => ({
    name: intentMap.get(u.intentId) ?? u.intentId,
    count: u.count,
  }));

  // Prepare stage performance data
  const stageData = stats.stagePerformance
    .filter((s) => s.avgDurationMs > 0)
    .map((s) => ({
      name: STAGE_LABELS[s.stage] ?? s.stage,
      avgMs: s.avgDurationMs,
      failCount: s.failCount,
    }));

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="mb-6 text-xl font-bold text-gray-900">Dashboard</h1>

      {/* KPI Cards */}
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard
          label="Total Runs"
          value={String(stats.totalRuns)}
          subtitle="All time"
        />
        <KpiCard
          label="Success Rate"
          value={`${stats.successRate}%`}
          color={successRateColor(stats.successRate)}
        />
        <KpiCard
          label="Avg Duration"
          value={formatDuration(stats.avgDurationMs)}
        />
        <KpiCard
          label="Total Cost"
          value={formatCost(stats.totalCost)}
          subtitle={`${stats.totalTokens.toLocaleString()} tokens`}
        />
      </div>

      {/* Charts Row */}
      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        {/* Runs Over Time */}
        <div className="rounded-lg border border-gray-200 bg-white p-4">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">
            Runs (Last 14 Days)
          </h3>
          {stats.runsByDay.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={stats.runsByDay}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11 }}
                  tickFormatter={(d: string) => d.slice(5)} // MM-DD
                />
                <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                <Tooltip
                  contentStyle={{ fontSize: 12 }}
                  labelFormatter={(d) => String(d)}
                />
                <Bar
                  dataKey="completed"
                  stackId="a"
                  fill="#34d399"
                  name="Completed"
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="failed"
                  stackId="a"
                  fill="#f87171"
                  name="Failed"
                  radius={[2, 2, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-[220px] items-center justify-center text-sm text-gray-400">
              No runs in the last 14 days
            </div>
          )}
        </div>

        {/* Intent Distribution */}
        <div className="rounded-lg border border-gray-200 bg-white p-4">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">
            Intent Usage
          </h3>
          {intentData.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={intentData} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis type="number" tick={{ fontSize: 11 }} allowDecimals={false} />
                <YAxis
                  type="category"
                  dataKey="name"
                  tick={{ fontSize: 11 }}
                  width={120}
                />
                <Tooltip contentStyle={{ fontSize: 12 }} />
                <Bar dataKey="count" name="Uses" radius={[0, 4, 4, 0]}>
                  {intentData.map((_, i) => (
                    <Cell
                      key={i}
                      fill={
                        ['#60a5fa', '#34d399', '#fbbf24', '#a78bfa', '#f87171', '#2dd4bf', '#fb923c', '#e879f9'][
                          i % 8
                        ]
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-[220px] items-center justify-center text-sm text-gray-400">
              No intent usage data yet
            </div>
          )}
        </div>
      </div>

      {/* Stage Performance + Recent Failures */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Stage Performance */}
        <div className="rounded-lg border border-gray-200 bg-white p-4">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">
            Avg Stage Duration
          </h3>
          {stageData.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={stageData} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis
                  type="number"
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v: number) => formatDuration(v)}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  tick={{ fontSize: 11 }}
                  width={80}
                />
                <Tooltip
                  contentStyle={{ fontSize: 12 }}
                  formatter={(v) => formatDuration(Number(v))}
                />
                <Bar
                  dataKey="avgMs"
                  name="Avg Duration"
                  fill="#60a5fa"
                  radius={[0, 4, 4, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-[220px] items-center justify-center text-sm text-gray-400">
              No stage data yet
            </div>
          )}
        </div>

        {/* Recent Failures */}
        <div className="rounded-lg border border-gray-200 bg-white p-4">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">
            Recent Failures
          </h3>
          {stats.recentFailures.length > 0 ? (
            <div className="space-y-2">
              {stats.recentFailures.map((f, i) => (
                <Link
                  key={i}
                  to="/agent/run/$id"
                  params={{ id: f.runId }}
                  className="block rounded-lg border border-red-100 bg-red-50/50 px-3 py-2.5 transition-colors hover:bg-red-50"
                >
                  <div className="flex items-center justify-between">
                    <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                      {f.stage}
                    </span>
                    <span className="text-[10px] text-gray-400">
                      {f.createdAt
                        ? new Date(f.createdAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : ''}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-gray-700">
                    {f.error}
                  </p>
                </Link>
              ))}
            </div>
          ) : (
            <div className="flex h-[220px] items-center justify-center text-sm text-gray-400">
              No failures recorded
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
