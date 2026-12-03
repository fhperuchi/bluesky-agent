interface HeaderProps {
  title: string;
  subtitle: string;
}

export function Header({ title, subtitle }: HeaderProps) {
  return (
    <header className="header">
      <div className="header-content">
        <h1 className="header-title">{title}</h1>
        <p className="header-subtitle">{subtitle}</p>
      </div>
      <div className="header-status">
        <span className="status-indicator" data-status="connected" />
        <span className="status-text">Valkey Connected</span>
      </div>
    </header>
  );
}
