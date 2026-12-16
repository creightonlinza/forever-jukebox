import { useRef, useState } from "react";
import { formatTrackDuration } from "../format";
import {
  addSpotify,
  addYoutube,
  selectSpotify,
  selectYoutube,
  submitSearch,
} from "../search";
import { useAppStore } from "../store";
import { uploadFile, uploadUrl } from "../upload";
import { useTranslation } from "react-i18next";
import { Modal, ModalHeader } from "@forever-jukebox/shared/ui/Modal";
import { PlaylistAddButton } from "./PlaylistAddButton";

function setOf(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function spotifyResultKey(
  item: { id?: string; name?: string; artist?: string; duration?: number },
  name: string,
  artist: string,
  duration: number,
) {
  return item.id ?? `${name}\u0000${artist}\u0000${duration}`;
}

function youtubeResultKey(
  item: { id?: string; title?: string; duration?: number },
  name: string,
  artist: string,
  duration: number,
) {
  return item.id ?? `${name}\u0000${artist}\u0000${item.title ?? ""}\u0000${duration}`;
}

// "default" (120x90) suits result rows; "hqdefault" (480x360) the preview. Both
// carry letterbox bars that the 16:9 crop trims.
function youtubeThumbnail(youtubeId: string, size: "default" | "hqdefault") {
  return `https://i.ytimg.com/vi/${encodeURIComponent(youtubeId)}/${size}.jpg`;
}

// Opens the preview from the video thumbnail, or from an icon if the thumbnail fails to load.
function YoutubePreviewButton({
  youtubeId,
  onOpen,
}: {
  youtubeId: string;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      className="search-open search-thumb-button"
      title={t("search.previewYoutube")}
      aria-label={t("search.previewYoutube")}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
    >
      {failed ? (
        <span
          className="material-symbols-outlined search-open-icon"
          aria-hidden="true"
        >
          open_in_new
        </span>
      ) : (
        <>
          <img
            src={youtubeThumbnail(youtubeId, "default")}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
          />
          <span
            className="material-symbols-outlined search-thumb-icon"
            aria-hidden="true"
          >
            open_in_new
          </span>
        </>
      )}
    </button>
  );
}

// Album art for a Spotify result row; hidden if it fails to load.
function ResultThumbnail({ src }: { src: string | null | undefined }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return null;
  }
  return (
    <img
      className="search-thumb"
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

function SearchResults() {
  const { t } = useTranslation();
  const results = useAppStore((s) => s.searchResults);
  const [youtubePreview, setYoutubePreview] = useState<{
    youtubeId: string;
    title: string;
    name: string;
    artist: string;
    duration: number;
  } | null>(null);
  const [thumbnailFailed, setThumbnailFailed] = useState(false);

  const closeYoutubePreview = () => setYoutubePreview(null);

  if (results.kind === "message") {
    return (
      <div className="search-results" id="search-results">
        {results.text()}
      </div>
    );
  }
  if (results.kind === "spotify") {
    return (
      <div className="search-results" id="search-results">
        <ol className="search-list" aria-label={t("search.resultsLabel")}>
          {results.items.map((item) => {
            const name =
              typeof item.name === "string" ? item.name : t("common.untitled");
            const artist = typeof item.artist === "string" ? item.artist : "";
            const title = artist ? `${name} — ${artist}` : name;
            const duration =
              typeof item.duration === "number" ? item.duration : 0;
            return (
              <li key={spotifyResultKey(item, name, artist, duration)}>
                <div className="search-item">
                  <button
                    type="button"
                    className="search-select"
                    data-track-name={name}
                    data-track-artist={artist}
                    onClick={() => selectSpotify({ name, artist, duration })}
                  >
                    <ResultThumbnail src={item.image} />
                    <strong>{title}</strong>
                    <span>{formatTrackDuration(item.duration)}</span>
                  </button>
                  <PlaylistAddButton
                    title={name}
                    onAdd={() =>
                      addSpotify({
                        name,
                        artist,
                        duration,
                        jobId: item.job_id ?? null,
                        sourceProvider: item.source_provider ?? null,
                      })
                    }
                  />
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    );
  }
  return (
    <div className="search-results" id="search-results">
      <ol className="search-list" aria-label={t("search.resultsLabel")}>
        {results.items.map(({ item, name, artist }) => {
          const title =
            typeof item.title === "string" ? item.title : t("common.untitled");
          const ytDuration =
            typeof item.duration === "number" ? item.duration : 0;
          const youtubeId = item.id ? String(item.id) : "";
          return (
            <li key={youtubeResultKey(item, name, artist, ytDuration)}>
              <div className="search-item">
                {item.id ? (
                  <YoutubePreviewButton
                    youtubeId={youtubeId}
                    onOpen={() => {
                      setThumbnailFailed(false);
                      setYoutubePreview({
                        youtubeId,
                        title,
                        name,
                        artist,
                        duration: ytDuration,
                      });
                    }}
                  />
                ) : null}
                <button
                  type="button"
                  className="search-select"
                  data-youtube-id={youtubeId}
                  data-track-name={name}
                  data-track-artist={artist}
                  onClick={() =>
                    selectYoutube({
                      youtubeId,
                      name,
                      artist,
                      duration: ytDuration,
                    })
                  }
                >
                  <strong>{title}</strong>
                  <span>{formatTrackDuration(item.duration)}</span>
                </button>
                {youtubeId ? (
                  <PlaylistAddButton
                    title={name}
                    onAdd={() =>
                      addYoutube({ youtubeId, name, artist, duration: ytDuration })
                    }
                  />
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      <Modal
        id="youtube-preview-modal"
        open={youtubePreview !== null}
        onClose={closeYoutubePreview}
        panelClassName="youtube-preview-panel"
      >
        <ModalHeader
          title={t("search.youtubePreview")}
          closeId="youtube-preview-close"
          closeLabel={t("common.close")}
          onClose={closeYoutubePreview}
        />
        <div className="modal-body">
          {youtubePreview && !thumbnailFailed ? (
            <div className="youtube-preview-thumbnail">
              <img
                src={youtubeThumbnail(youtubePreview.youtubeId, "hqdefault")}
                alt={t("search.youtubeThumbnailAlt", {
                  title: youtubePreview.title,
                })}
                referrerPolicy="no-referrer"
                onError={() => setThumbnailFailed(true)}
              />
            </div>
          ) : (
            <p className="modal-hint">{t("search.thumbnailUnavailable")}</p>
          )}
        </div>
        <div className="modal-footer">
          {youtubePreview ? (
            <button
              type="button"
              id="youtube-preview-use"
              onClick={() => {
                const { youtubeId, name, artist, duration } = youtubePreview;
                closeYoutubePreview();
                selectYoutube({ youtubeId, name, artist, duration });
              }}
            >
              {t("search.useResult")}
            </button>
          ) : null}
          {youtubePreview ? (
            <a
              className="youtube-preview-open"
              href={`https://www.youtube.com/watch?v=${encodeURIComponent(youtubePreview.youtubeId)}`}
              target="_blank"
              rel="noreferrer"
            >
              {t("search.openYoutube")}
            </a>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}

export function SearchPanel() {
  const { t } = useTranslation();
  const searchTab = useAppStore((s) => s.searchTab);
  const appConfig = useAppStore((s) => s.appConfig);
  const query = useAppStore((s) => s.searchQuery);
  const hint = useAppStore((s) => s.searchHint);
  const [searchBusy, setSearchBusy] = useState(false);
  const [fileBusy, setFileBusy] = useState(false);
  const [urlBusy, setUrlBusy] = useState(false);
  const [urlValue, setUrlValue] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const allowUpload = Boolean(appConfig?.allow_user_upload);
  const allowUrl = Boolean(appConfig?.allow_user_url);
  const showUpload = allowUpload || allowUrl;
  const extList = (appConfig?.allowed_upload_exts || []).join(", ");
  const maxSize = appConfig?.max_upload_size
    ? `${Math.round(appConfig.max_upload_size / (1024 * 1024))} MB`
    : t("common.unknown").toLowerCase();

  const triggerSearch = async () => {
    if (searchBusy) {
      return;
    }
    setSearchBusy(true);
    try {
      await submitSearch();
    } finally {
      setSearchBusy(false);
    }
  };

  const handleUploadFile = async () => {
    if (fileBusy) {
      return;
    }
    setFileBusy(true);
    try {
      await uploadFile(
        fileInputRef.current?.files?.[0] ?? null,
        () => {
          if (fileInputRef.current) {
            fileInputRef.current.value = "";
          }
        },
      );
    } finally {
      setFileBusy(false);
    }
  };

  const handleUploadUrl = async () => {
    if (urlBusy) {
      return;
    }
    setUrlBusy(true);
    try {
      await uploadUrl(urlValue, () => setUrlValue(""));
    } finally {
      setUrlBusy(false);
    }
  };

  return (
    <section className="panel tab-panel" data-tab-panel="search">
      <div
        className={setOf("subtabs", !showUpload && "hidden")}
        id="search-subtabs"
      >
        <button
          type="button"
          className={setOf("subtab-btn", searchTab === "search" && "active")}
          data-search-subtab="search"
          onClick={() => useAppStore.setState({ searchTab: "search" })}
        >
          {t("common.search")}
        </button>
        <span className="subtab-spacer" aria-hidden="true"></span>
        <button
          type="button"
          className={setOf("subtab-btn", searchTab === "upload" && "active")}
          data-search-subtab="upload"
          onClick={() => useAppStore.setState({ searchTab: "upload" })}
        >
          {t("common.upload")}
        </button>
      </div>
      <div className="panel-title" id="search-panel-title">
        {searchTab === "search" ? t("common.search") : t("common.upload")}
      </div>
      <div
        className={setOf("search-panel", searchTab !== "search" && "hidden")}
        id="search-panel"
      >
        <div className="search-hint" id="search-hint">
          {hint()}
        </div>
        <form
          className="search-bar search-bar-inline"
          id="search-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void triggerSearch();
          }}
        >
          <input
            id="search-input"
            className="search-input"
            type="search"
            placeholder={t("search.placeholder")}
            maxLength={100}
            autoComplete="off"
            value={query}
            onChange={(event) =>
              useAppStore.setState({ searchQuery: event.target.value })
            }
          />
          <button
            id="search-button"
            className={setOf("search-inline-action", searchBusy && "is-loading")}
            type="submit"
            aria-label={t("common.search")}
            title={t("common.search")}
            aria-busy={searchBusy}
            disabled={searchBusy}
          >
            <span
              className="material-symbols-outlined search-inline-icon"
              aria-hidden="true"
            >
              search
            </span>
          </button>
        </form>
        <SearchResults />
      </div>
      <div
        className={setOf("upload-panel", searchTab !== "upload" && "hidden")}
        id="upload-panel"
      >
        <div
          className={setOf("upload-section", !allowUpload && "hidden")}
          id="upload-file-section"
        >
          <div className="upload-title">{t("search.uploadFile")}</div>
          <div className="upload-hint" id="upload-file-hint">
            {allowUpload
              ? t("search.maxFileSize", {
                  size: maxSize,
                  extensions: extList,
                })
              : ""}
          </div>
          <div className="search-bar">
            <input
              id="upload-file-input"
              ref={fileInputRef}
              className="search-input"
              type="file"
              accept={
                allowUpload
                  ? (appConfig?.allowed_upload_exts || []).join(",")
                  : undefined
              }
            />
            <button
              type="button"
              id="upload-file-button"
              className={setOf(fileBusy && "is-loading") || undefined}
              aria-busy={fileBusy}
              disabled={fileBusy}
              onClick={() => void handleUploadFile()}
            >
              {t("search.load")}
            </button>
          </div>
        </div>
        <div
          className={setOf("upload-section", !allowUrl && "hidden")}
          id="upload-youtube-section"
        >
          <div className="upload-title">{t("search.uploadUrl")}</div>
          <div className="upload-hint">{t("search.supportedSources")}</div>
          <form
            className="search-bar"
            id="upload-youtube-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void handleUploadUrl();
            }}
          >
            <input
              id="upload-youtube-input"
              className="search-input"
              type="url"
              placeholder={t("search.urlPlaceholder")}
              autoComplete="off"
              value={urlValue}
              onChange={(event) => setUrlValue(event.target.value)}
            />
            <button
              id="upload-youtube-button"
              className={setOf(urlBusy && "is-loading") || undefined}
              aria-busy={urlBusy}
              disabled={urlBusy}
              type="submit"
            >
              {t("search.load")}
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
