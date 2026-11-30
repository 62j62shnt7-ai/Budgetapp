import { useImperativeHandle, useLayoutEffect, useRef, type ComponentPropsWithRef } from 'react';

type Props = Omit<ComponentPropsWithRef<'dialog'>, 'open' | 'onClose' | 'onCancel' | 'onClick'> & {
  onDismiss: () => void;
};

/** Mount only while open. Every dialog, including nested dialogs, owns its
 * native top-layer entry and releases it before React detaches the element. */
export function NativeDialog({ ref, onDismiss, children, onKeyDown, className = '', ...rest }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const outsidePress = useRef(false);
  useImperativeHandle(ref, () => dialogRef.current!, []);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previous = document.activeElement;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  const isOutside = (dialog: HTMLDialogElement, x: number, y: number) => {
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    return x < left || x > right || y < top || y > bottom;
  };

  return (
    <dialog
      {...rest}
      ref={dialogRef}
      className={`native-dialog ${className}`}
      {...{ closedby: 'closerequest' }}
      onPointerDown={event => {
        outsidePress.current = event.target === event.currentTarget &&
          isOutside(event.currentTarget, event.clientX, event.clientY);
      }}
      onClick={event => {
        const dismiss = outsidePress.current && event.target === event.currentTarget &&
          isOutside(event.currentTarget, event.clientX, event.clientY);
        outsidePress.current = false;
        if (!dismiss) return;
        event.preventDefault();
        event.stopPropagation();
        onDismiss();
      }}
      onCancel={event => {
        event.preventDefault();
        event.stopPropagation();
        onDismiss();
      }}
      onKeyDown={event => {
        onKeyDown?.(event);
        if (event.defaultPrevented || event.key !== 'Tab') return;
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]'
        )).filter(element => element.getClientRects().length > 0 && element.closest('dialog') === event.currentTarget);
        const first = controls[0], last = controls[controls.length - 1];
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }}
    >
      {children}
    </dialog>
  );
}
