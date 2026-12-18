import { blurMouseActivatedControl } from "../ui";
import { useTranslation } from "react-i18next";

export function PlaylistAddButton({
  title,
  onAdd,
}: {
  title: string;
  onAdd: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="playlist-add-button"
      title={t("playlist.add")}
      aria-label={t("playlist.addNamed", {
        title: title || t("common.track"),
      })}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onAdd();
        blurMouseActivatedControl(event.nativeEvent);
      }}
    >
      <span
        className="material-symbols-outlined playlist-add-icon"
        aria-hidden="true"
      >
        add_circle
      </span>
    </button>
  );
}
