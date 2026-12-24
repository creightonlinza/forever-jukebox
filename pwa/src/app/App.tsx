import {
  BrowserRouter,
  Link,
  useLocation,
} from "react-router-dom";
import { AppStateProvider, useAppState } from "./state/AppState";
import { Home } from "./routes/Home";
import { Listen } from "./routes/Listen";
import { Faq } from "./routes/Faq";
import { useInstallPrompt } from "./hooks/useInstallPrompt";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBarPulse } from "@forever-jukebox/shared/ui/useBarPulse";
import { SymbolIcon } from "@/ui/components/SymbolIcon";
import { isAndroid } from "@/shared/utils/platform";
import { PLAY_BADGE_URL, PLAY_STORE_URL } from "./constants";

type InstallGateProps = {
  canInstall: boolean;
  promptInstall: () => Promise<"accepted" | "dismissed" | null>;
};

function InstallGate({ canInstall, promptInstall }: InstallGateProps) {
  const { t } = useTranslation();
  const playContent = (
    <>
      <a
        className="install-gate__play"
        href={PLAY_STORE_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        <img
          className="install-gate__play-badge"
          src={PLAY_BADGE_URL}
          alt={t("install.playAction")}
          width={646}
          height={250}
        />
      </a>
      <p className="install-gate__hint">{t("install.playHint")}</p>
    </>
  );
  const pwaContent = (
    <>
      {canInstall ? (
        <button
          className="tab-btn install-gate__action"
          type="button"
          onClick={() => void promptInstall()}
        >
          {t("install.action")}
        </button>
      ) : null}
      <p className="install-gate__hint">
        {canInstall
          ? t("install.afterInstall")
          : t("install.browserMenu")}
      </p>
    </>
  );
  const [primary, secondary] = isAndroid()
    ? [playContent, pwaContent]
    : [pwaContent, playContent];
  return (
    <div className="install-gate">
      <section className="install-gate__panel">
        <div className="hero-title-frame install-gate__title-frame">
          <h1 className="hero-title-neon install-gate__title">
            FOREVER <span className="hero-title-jukebox">JUKEBOX</span>
          </h1>
        </div>
        <p className="install-gate__subtitle">
          {t("install.subtitle")}
        </p>
        <div className="install-gate__option">{primary}</div>
        <p className="install-gate__hint install-gate__divider">
          {t("common.or")}
        </p>
        <div className="install-gate__option install-gate__option--secondary">
          {secondary}
        </div>
      </section>
    </div>
  );
}

function AppLayout() {
  const { t } = useTranslation();
  const location = useLocation();
  const { isListenLoading, getBarProgress, setIsSettingsOpen } = useAppState();
  const { canInstall, isGateUnlocked, promptInstall } = useInstallPrompt();
  const isListenRoute = location.pathname === "/listen";
  const isFaqRoute = location.pathname === "/faq";
  const isHomeRoute = !isListenRoute && !isFaqRoute;
  const hideTabsWhileLoading =
    isListenRoute && isListenLoading;
  // The Listen tab pulses while its audio runs on another tab.
  const pulseProgress = isListenRoute ? null : getBarProgress;
  const listenTabRef = useRef<HTMLAnchorElement>(null);
  useBarPulse(listenTabRef, pulseProgress);
  // Listen renders its play-mode select into this header slot.
  const [modeSlot, setModeSlot] = useState<HTMLDivElement | null>(null);

  if (!isGateUnlocked) {
    return (
      <InstallGate canInstall={canInstall} promptInstall={promptInstall} />
    );
  }

  return (
    <div className="app">
      <header className="hero">
        <div className="hero-main">
          <div className="hero-title">
            <div className="hero-title-frame">
              <h1 className="hero-title-neon">
                FOREVER <span className="hero-title-jukebox">JUKEBOX</span>
              </h1>
            </div>
            <span className="hero-subtitle">{t("navigation.offlineApp")}</span>
            <div className="hero-mode-slot" ref={setModeSlot} />
          </div>
          {!hideTabsWhileLoading ? (
            <nav className="tabs" aria-label={t("navigation.primary")}>
              <Link
                className={`tab-btn ${isHomeRoute ? "active" : ""}`}
                to="/"
              >
                {t("common.home")}
              </Link>
              <Link
                ref={listenTabRef}
                className={`tab-btn ${isListenRoute ? "active" : ""} ${
                  pulseProgress ? "is-playing" : ""
                }`}
                to="/listen"
              >
                {t("common.listen")}
              </Link>
              <Link
                className={`tab-btn ${isFaqRoute ? "active" : ""}`}
                to="/faq"
              >
                {t("common.faq")}
              </Link>
              <button
                id="settings-open"
                className="tab-btn settings-button"
                type="button"
                aria-label={t("settings.open")}
                title={t("settings.open")}
                onClick={() => setIsSettingsOpen(true)}
              >
                <SymbolIcon className="settings-button-icon" name="settings" />
              </button>
            </nav>
          ) : null}
        </div>
      </header>
      <main className="app__main">
        <section
          style={{ display: isHomeRoute ? "block" : "none" }}
          aria-hidden={!isHomeRoute}
        >
          <Home />
        </section>
        <section
          style={{ display: isListenRoute ? "block" : "none" }}
          aria-hidden={!isListenRoute}
        >
          <Listen isActive={isListenRoute} modeSlot={modeSlot} />
        </section>
        <section
          style={{ display: isFaqRoute ? "block" : "none" }}
          aria-hidden={!isFaqRoute}
        >
          <Faq />
        </section>
      </main>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AppStateProvider>
        <AppLayout />
      </AppStateProvider>
    </BrowserRouter>
  );
}
