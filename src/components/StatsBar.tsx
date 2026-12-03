interface StatsBarProps {
  total: number;
  filtered: number;
  criticalCount: number;
  highCount: number;
  loading: boolean;
}

export function StatsBar({ total, filtered, criticalCount, highCount, loading }: StatsBarProps) {
  if (loading) {
    return (
      <div className="stats-bar loading">
        <div className="stat-skeleton" />
        <div className="stat-skeleton" />
        <div className="stat-skeleton" />
        <div className="stat-skeleton" />
      </div>
    );
  }

  return (
    <div className="stats-bar" role="status" aria-live="polite">
      <div className="stat">
        <span className="stat-value">{total.toLocaleString()}</span>
        <span className="stat-label">Total CVEs</span>
      </div>
      <div className="stat">
        <span className="stat-value">{filtered.toLocaleString()}</span>
        <span className="stat-label">Showing</span>
      </div>
      <div className="stat">
        <span className="stat-value" id="critical-count">
          {criticalCount.toLocaleString()}
        </span>
        <span className="stat-label">Critical</span>
      </div>
      <div className="stat">
        <span className="stat-value" id="high-count">
          {highCount.toLocaleString()}
        </span>
        <span className="stat-label">High</span>
      </div>
    </div>
  );
}
