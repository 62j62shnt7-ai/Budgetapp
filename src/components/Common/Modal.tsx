import React, { useId } from 'react';
import { X } from 'lucide-react';
import { NativeDialog } from './NativeDialog';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  maxWidth?: string;
  className?: string;
  id?: string;
  showCloseButton?: boolean;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = '520px',
  className = '',
  id,
  showCloseButton = true,
}) => {
  const headingId = useId();
  if (!isOpen) return null;

  return (
    <NativeDialog
      id={id}
      aria-labelledby={title ? headingId : undefined}
      className={`modern-top-layer-dialog ${className}`}
      style={{ maxWidth }}
      onDismiss={onClose}
    >
      <div className="dialog-shell">
        {(title || showCloseButton) && (
          <div className="dialog-heading">
            {title && (typeof title === 'string' ? <h3 id={headingId} style={{ margin: 0 }}>{title}</h3> : <div id={headingId}>{title}</div>)}
            {showCloseButton && (
              <button
                className="icon-button close-dialog-btn"
                type="button"
                aria-label="Close"
                onClick={onClose}
              >
                <X size={16} />
              </button>
            )}
          </div>
        )}
        {subtitle && <p className="dialog-subtitle">{subtitle}</p>}
        <div className="dialog-body-content">{children}</div>
      </div>
    </NativeDialog>
  );
};
