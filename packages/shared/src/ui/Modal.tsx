import { useRef, type ReactNode } from "react";
import { useModalKeyboard } from "./useModalKeyboard";

// Modal primitive matching the existing .modal/.modal-panel CSS: visibility
// via the "open" class, backdrop click closes. All modals close on Escape and
// trap Tab focus while open; focus returns to the prior element on close.
export function Modal({
  id,
  open,
  onClose,
  panelClassName,
  role = "dialog",
  ariaModal = true,
  ariaLabelledBy,
  ariaDescribedBy,
  backdropLabel,
  children,
}: {
  id?: string;
  open: boolean;
  onClose: () => void;
  panelClassName?: string;
  role?: string;
  ariaModal?: boolean;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  // Renders a .modal-backdrop button behind the panel.
  backdropLabel?: string;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useModalKeyboard(panelRef, open, onClose);

  return (
    <div
      id={id}
      className={open ? "modal open" : "modal"}
      role={role}
      aria-modal={ariaModal}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      // The real keyboard path is the window-level Escape listener in
      // useModalKeyboard (it must coordinate stacked modals); this local handler mirrors it
      // for direct backdrop focus and static analyzers. onClose is a
      // setState(false) everywhere, so the duplicate call is idempotent.
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      {backdropLabel !== undefined ? (
        <button className="modal-backdrop" type="button" onClick={onClose} aria-label={backdropLabel} />
      ) : null}
      <div
        ref={panelRef}
        className={panelClassName ? `modal-panel ${panelClassName}` : "modal-panel"}
      >
        {children}
      </div>
    </div>
  );
}

export function ModalHeader({
  title,
  closeId,
  closeLabel,
  onClose,
  children,
}: {
  title?: string;
  closeId?: string;
  closeLabel: string;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="modal-header">
      {title !== undefined ? <h2>{title}</h2> : null}
      {children}
      <button
        type="button"
        id={closeId}
        className="modal-close"
        aria-label={closeLabel}
        title={closeLabel}
        onClick={onClose}
      >
        <span
          className="material-symbols-outlined modal-close-icon"
          aria-hidden="true"
        >
          close
        </span>
      </button>
    </div>
  );
}
