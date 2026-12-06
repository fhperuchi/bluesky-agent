import { useConnectionState } from 'typeferry/react';

interface HeaderProps {
  title: string;
  subtitle: string;
  liveEventCount?: number;
  scrapedPostsCount?: number;
}

export function Header({ title, subtitle, liveEventCount = 0, scrapedPostsCount }: HeaderProps) {
  const { isOnline, isConnecting, isReconnecting } = useConnectionState();

  const status = isOnline ? 'connected' : isConnecting || isReconnecting ? 'connecting' : 'offline';

  const statusText = isOnline
    ? 'Valkey & TypeFerry Live'
    : isConnecting || isReconnecting
      ? 'Connecting...'
      : 'Offline';

  return (
    <header className="header">
      <div className="header-content">
        <h1 className="header-title">{title}</h1>
        <p className="header-subtitle">{subtitle}</p>
      </div>
      <div className="header-status">
        {scrapedPostsCount !== undefined && (
          <span
            className="scraped-pill"
            title="BlueSky posts scraped"
            data-testid="scraped-posts-count"
          >
            📡 {scrapedPostsCount.toLocaleString()} posts scraped
          </span>
        )}
        {liveEventCount > 0 && (
          <span className="live-pill" title="Real-time updates received">
            ⚡ {liveEventCount} live update{liveEventCount === 1 ? '' : 's'}
          </span>
        )}
        <span className={`status-indicator ${status}`} data-status={status} />
        <span className="status-text">{statusText}</span>
      </div>
    </header>
  );
}
