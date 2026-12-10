import { useTranslation } from "react-i18next";
import { Modal, ModalHeader } from "@forever-jukebox/shared/ui/Modal";
import { formatDuration } from "@forever-jukebox/shared/ui/format";
import { SymbolIcon } from "@/ui/components/SymbolIcon";

export function InfoModal({
  trackDurationSeconds,
  totalBeats,
  totalBranches,
  deletedBranches,
  onClose,
}: {
  trackDurationSeconds: number;
  totalBeats: number;
  totalBranches: number;
  deletedBranches: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal open onClose={onClose} ariaLabelledBy="info-title" backdropLabel={t("listen.closeTrackInfoDialog")}>
      <ModalHeader closeLabel={t("common.close")} onClose={onClose}>
        <h2 id="info-title">{t("info.title")}</h2>
      </ModalHeader>
      <div className="modal-body info-body">
        <div className="info-row">
          <span className="info-label">{t("info.trackLength")}</span>
          <span>{formatDuration(trackDurationSeconds)}</span>
        </div>
        <div className="info-row">
          <span className="info-label">{t("info.totalBeats")}</span>
          <span>{totalBeats}</span>
        </div>
        <div className="info-row">
          <span className="info-label">{t("info.totalBranches")}</span>
          <span>{totalBranches}</span>
        </div>
        <div className="info-row">
          <span className="info-label">{t("info.deletedBranches")}</span>
          <span>{deletedBranches}</span>
        </div>
        <h4>{t("info.keyboardCommands")}</h4>
        <div className="info-row">
          <span className="info-label">{t("info.space")}</span>
          <span>{t("info.spaceAction")}</span>
        </div>
        <div className="info-row">
          <span className="info-label">{t("info.shift")}</span>
          <span>{t("info.shiftAction")}</span>
        </div>
        <div className="info-row">
          <span className="info-label">{t("info.arrows")}</span>
          <span>{t("info.arrowsAction")}</span>
        </div>
        <div className="info-row">
          <span className="info-label">
            {t("info.velocity")}
            <span
              className="info-help"
              role="img"
              title={t("info.velocityNote")}
              aria-label={t("info.velocityNote")}
            >
              <SymbolIcon className="info-help-icon" name="help" />
            </span>
          </span>
          <span>{t("info.velocityAction")}</span>
        </div>
        <div className="info-row">
          <span className="info-label">{t("info.velocityReset")}</span>
          <span>{t("info.velocityResetAction")}</span>
        </div>
        <div className="info-row">
          <span className="info-label">{t("info.freeze")}</span>
          <span>{t("info.freezeAction")}</span>
        </div>
        <div className="info-row">
          <span className="info-label">{t("info.anchor")}</span>
          <span>{t("info.anchorAction")}</span>
        </div>
        <div className="info-row">
          <span className="info-label">{t("info.customAnchor")}</span>
          <span>{t("info.customAnchorAction")}</span>
        </div>
        <div className="info-row">
          <span className="info-label">{t("info.delete")}</span>
          <span>{t("info.deleteAction")}</span>
        </div>
        <div className="info-row">
          <span className="info-label">{t("info.extras")}</span>
          <span>{t("info.extrasAction")}</span>
        </div>
        <div className="info-row">
          <span className="info-label">{t("info.home")}</span>
          <span>{t("info.homeAction")}</span>
        </div>
      </div>
    </Modal>
  );
}
