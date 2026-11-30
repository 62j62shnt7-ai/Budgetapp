import React, { useId, useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';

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
  const dialogRef = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !isOpen) return;
    const previous = document.activeElement;
    try {
      dialog.showModal();
    } catch {
      dialog.setAttribute('open', '');
    }
    return () => {
      // Close the native top layer before React detaches the element, clearing
      // page inertness as well as the visual backdrop on every close path.
      if (dialog.open) dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [isOpen]);

  // Let React handle outside clicks once. Native light-dismiss can close on
  // pointer-up before the click reaches this dialog, retargeting it to the page.
  const handleBackdropClick = (e: React.MouseEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog || e.target !== dialog) return;

    const rect = dialog.getBoundingClientRect();
    const isInsideContent =
      rect.top <= e.clientY &&
      e.clientY <= rect.top + rect.height &&
      rect.left <= e.clientX &&
      e.clientX <= rect.left + rect.width;

    if (!isInsideContent) {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  if (!isOpen) return null;

  return (
    <dialog
      ref={dialogRef}
      id={id}
      aria-labelledby={title ? headingId : undefined}
      className={`native-dialog modern-top-layer-dialog ${className}`}
      style={{ maxWidth }}
      {...{ closedby: 'closerequest' }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]'))
          .filter(element => element.getClientRects().length > 0);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }}
      onClick={handleBackdropClick}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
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
    </dialog>
  );
};
