import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore, type ViewTab } from '../../store/useBudgetStore';
import { getSyncStatusPresentation } from '../../utils/syncPresentation';
import { BarChart3, ChevronLeft, ChevronRight, Cloud } from 'lucide-react';
import { viewGroups, workspaceViews } from './workspaceViews';

interface SidebarProps {
  onOpenDriveSync?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ onOpenDriveSync }) => {
  const {
    activeTab,
    setActiveTab,
    sidebarCollapsed,
    toggleSidebar,
    closeMobileSidebar,
    driveUser,
    driveSyncStatus,
    driveAutoSync,
    hasUnsyncedChanges,
  } = useBudgetStore(
    useShallow((state) => ({
      activeTab: state.activeTab,
      setActiveTab: state.setActiveTab,
      sidebarCollapsed: state.sidebarCollapsed,
      toggleSidebar: state.toggleSidebar,
      closeMobileSidebar: state.closeMobileSidebar,
      driveUser: state.driveUser,
      driveSyncStatus: state.driveSyncStatus,
      driveAutoSync: state.driveAutoSync,
      hasUnsyncedChanges: state.hasUnsyncedChanges,
    }))
  );

  const {
    label: syncLabel,
    dotColor,
    isExpired,
    isConnected,
  } = getSyncStatusPresentation({
    driveUser,
    driveAutoSync,
    driveSyncStatus,
    hasUnsyncedChanges,
  });

  const handleTabClick = (tabId: ViewTab) => {
    setActiveTab(tabId);
    if (typeof window !== 'undefined' && window.innerWidth <= 980) {
      closeMobileSidebar();
    }
  };

  const handleCollapseClick = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 980) {
      closeMobileSidebar();
    } else {
      toggleSidebar();
    }
  };

  return (
    <>
      <aside className={`sidebar ${sidebarCollapsed ? 'collapsed' : ''}`} aria-label="Main sidebar">
        <div className="brand">
          <div
            className="brand-mark"
            title="Budget Control"
          >
            <BarChart3 size={22} aria-hidden="true" />
          </div>
          <div className="brand-details" style={{ flex: 1, minWidth: 0 }}>
            <strong>Budget Control</strong>
            <small>Personal workspace</small>
          </div>
          <button
            className="sidebar-toggle-btn"
            id="sidebarCollapseBtn"
            type="button"
            title={sidebarCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={handleCollapseClick}
          >
            {sidebarCollapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
          </button>
        </div>

        <nav className="nav" aria-label="Main views">
          {viewGroups.map(({ label, tabs }) => (
            <div className="workspace-nav-group" key={label}>
              <span className="workspace-nav-caption">{label}</span>
              {tabs.map((tab) => {
                const { title, icon: Icon } = workspaceViews[tab];
                return (
                  <button key={tab} className={`nav-item ${activeTab === tab ? 'active' : ''}`}
                    data-view={tab} data-tooltip={title} type="button"
                    title={sidebarCollapsed ? title : undefined} aria-label={title}
                    aria-current={activeTab === tab ? 'page' : undefined}
                    onClick={() => handleTabClick(tab)}>
                    <span className="nav-icon"><Icon size={17} aria-hidden="true" /></span>
                    <span className="nav-label">{title}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {onOpenDriveSync && (
          <div className="sidebar-sync-footer">
            <button
              type="button"
              className="ghost-button sidebar-sync-button"
              onClick={onOpenDriveSync}
              title={`Google Drive: ${syncLabel}${driveUser ? ` (${driveUser.email})` : ''}`}
            >
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Cloud size={17} color={isExpired ? '#ef4444' : isConnected ? 'var(--blue, #3b82f6)' : 'var(--muted)'} />
                <span
                  style={{
                    position: 'absolute',
                    bottom: '-1px',
                    right: '-2px',
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    background: dotColor,
                    border: '1px solid var(--surface, #1e293b)',
                  }}
                />
              </div>
              {!sidebarCollapsed && (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', overflow: 'hidden', textAlign: 'left' }}>
                  <span style={{ fontWeight: 600, fontSize: '11.5px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '140px' }}>
                    {isConnected ? (driveUser?.name || 'Google Drive') : 'Connect Drive'}
                  </span>
                  <span style={{ fontSize: '10px', opacity: 0.7, color: isExpired ? '#ef4444' : 'inherit' }}>
                    {syncLabel}
                  </span>
                </div>
              )}
            </button>
          </div>
        )}
      </aside>
      <div
        className="sidebar-backdrop"
        id="sidebarBackdrop"
        onClick={closeMobileSidebar}
      />
    </>
  );
};

