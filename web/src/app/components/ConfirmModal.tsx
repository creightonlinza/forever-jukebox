import { useTranslation } from "react-i18next";
import { Modal } from "@forever-jukebox/shared/ui/Modal";

// Cancel comes first so it takes initial focus.
export function ConfirmModal({
  id,
  open,
  title,
  message,
  confirmLabel,
  busy = false,
  onConfirm,
  onClose,
}: {
  id: string;
  open: boolean;
  title: string;
  message?: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      id={`${id}-modal`}
      open={open}
      onClose={onClose}
      panelClassName="confirm-panel"
      ariaLabelledBy={`${id}-title`}
      ariaDescribedBy={message ? `${id}-message` : undefined}
    >
      <div className="modal-header">
        <h2 id={`${id}-title`}>{title}</h2>
      </div>
      {message ? (
        <div className="modal-body">
          <p id={`${id}-message`} className="modal-hint">
            {message}
          </p>
        </div>
      ) : null}
      <div className="modal-footer">
        <button
          id={`${id}-cancel`}
          type="button"
          disabled={busy}
          onClick={onClose}
        >
          {t("common.cancel")}
        </button>
        <button
          id={`${id}-accept`}
          className={busy ? "danger-button is-loading" : "danger-button"}
          type="button"
          disabled={busy}
          aria-busy={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
