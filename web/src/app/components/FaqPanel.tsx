import { useSyncExternalStore, type ReactNode } from "react";
import { trackEvent } from "../analytics";
import { getLocation, navigate, subscribeLocation } from "../history";
import { pathForFaqSubtab, type FaqSubtabId } from "../tabs";
import { Trans, useTranslation } from "react-i18next";
import { HeroSocials } from "./Hero";

const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.foreverjukebox.app.play";
const ANDROID_RELEASES_URL = "https://github.com/creightonlinza/forever-jukebox-android/releases/latest";

// Sharing a name makes the browser keep one FAQ section open at a time.
function FaqItem({
  title,
  open,
  children,
}: {
  title: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details name="faq" open={open}>
      <summary>
        <h4>{title}</h4>
      </summary>
      {children}
    </details>
  );
}

export function FaqPanel() {
  const { t } = useTranslation();
  const location = useSyncExternalStore(subscribeLocation, getLocation);
  const subtab: FaqSubtabId = location.pathname.startsWith("/whats-new")
    ? "whats-new"
    : "faq";

  const handleSubtabClick = (subtabId: FaqSubtabId) => {
    navigate(pathForFaqSubtab(subtabId));
  };

  return (
    <section className="panel tab-panel" data-tab-panel="faq">
      <div className="subtabs" id="faq-subtabs">
        <button
          type="button"
          className={subtab === "faq" ? "subtab-btn active" : "subtab-btn"}
          data-faq-subtab="faq"
          onClick={() => handleSubtabClick("faq")}
        >
          {t("common.faq")}
        </button>
        <span className="subtab-spacer" aria-hidden="true"></span>
        <button
          type="button"
          className={subtab === "whats-new" ? "subtab-btn active" : "subtab-btn"}
          data-faq-subtab="whats-new"
          onClick={() => handleSubtabClick("whats-new")}
        >
          <span
            className="material-symbols-outlined subtab-icon subtab-icon-filled"
            aria-hidden="true"
          >
            check_circle
          </span>
          <span>{t("faq.whatsNew")}</span>
        </button>
      </div>
      <div className="panel-title" id="faq-panel-title">
        {subtab === "faq" ? t("common.faq") : t("faq.whatsNew")}
      </div>
      <div
        className={subtab === "faq" ? "faq" : "faq hidden"}
        id="faq-panel"
      >
        <HeroSocials className="faq-socials" />
        <FaqItem title={t("faq.whatTitle")} open>
          <p>
            <Trans
              i18nKey="faq.whatBody"
              components={{
                infinite: <a href="https://musicmachinery.com/2012/11/12/the-infinite-jukebox/" target="_blank" rel="noreferrer">Infinite Jukebox</a>,
                canon: <a href="https://musicmachinery.com/2014/03/18/how-the-autocanonizer-works/" target="_blank" rel="noreferrer">Autocanonizer</a>,
                author: <a href="https://creighton.dev" target="_blank" rel="noreferrer">Creighton Linza</a>,
              }}
            />
          </p>
          <p>
            <Trans
              i18nKey="faq.playModesBody"
              components={{
                wub: <a href="https://github.com/psobot/wub-machine" target="_blank" rel="noreferrer">Wub Machine</a>,
              }}
            />
          </p>
          <p>{t("faq.playModesSwitch")}</p>
        </FaqItem>
        <FaqItem title={t("faq.howTitle")}>
          <p>{t("faq.howBody")}</p>
          <p>{t("faq.howAnalysis")}</p>
          <p>
            <Trans
              i18nKey="faq.sourceBody"
              components={{
                repo: <a href="https://github.com/creightonlinza/forever-jukebox/" target="_blank" rel="noreferrer">forever-jukebox</a>,
              }}
            />
          </p>
        </FaqItem>
        <FaqItem title={t("faq.tuneTitle")}>
          <ul>
            <li>{t("faq.tuneOpen")}</li>
            <li>{t("faq.tuneThreshold")}</li>
            <li>{t("faq.tuneProbability")}</li>
            <li><Trans i18nKey="faq.tuneMinJump" /></li>
            <li><Trans i18nKey="faq.tuneOnlyReverse" /></li>
            <li><Trans i18nKey="faq.tuneRemoveSequential" /></li>
            <li><Trans i18nKey="faq.tuneHighlightAnchor" /></li>
            <li><Trans i18nKey="faq.tuneHighlightUpcoming" /></li>
            <li>{t("faq.tuneDelete")}</li>
            <li>{t("faq.tuneDeleteTouch")}</li>
            <li>{t("faq.tuneReset")}</li>
          </ul>
        </FaqItem>
        <FaqItem title={t("faq.modesTitle")}>
          <ul>
            <li>{t("faq.modesOpen")}</li>
            <li><Trans i18nKey="faq.modesTempo" /></li>
            <li><Trans i18nKey="faq.modes8d" /></li>
            <li><Trans i18nKey="faq.modes8bit" /></li>
            <li><Trans i18nKey="faq.modesLofi" /></li>
            <li><Trans i18nKey="faq.modesUnderwater" /></li>
            <li><Trans i18nKey="faq.modesCathedral" /></li>
            <li>
              <Trans
                i18nKey="faq.modesRemix"
                components={{
                  remix: <a href="https://github.com/echonest/remix" target="_blank" rel="noreferrer">Echo Nest Remix</a>,
                }}
              />
            </li>
            <li><Trans i18nKey="faq.modesInstrumental" /></li>
          </ul>
        </FaqItem>
        <FaqItem title={t("faq.favoritesTitle")}>
          <ul>
            <li>{t("faq.favoritesSave")}</li>
            <li>{t("faq.favoritesTuning")}</li>
            <li>{t("faq.favoritesUpdate")}</li>
          </ul>
        </FaqItem>
        <FaqItem title={t("faq.playlistsTitle")}>
          <ul>
            <li>{t("faq.playlistsBuild")}</li>
            <li>{t("faq.playlistsUse")}</li>
            <li>{t("faq.playlistsManage")}</li>
            <li>{t("faq.playlistsNavigate")}</li>
            <li>{t("faq.playlistsJukebox")}</li>
            <li>{t("faq.playlistsEnd")}</li>
            <li>{t("faq.playlistsLocal")}</li>
          </ul>
        </FaqItem>
        <FaqItem title={t("faq.loadingTitle")}>
          <ul>
            <li>{t("faq.loadingAnalyze")}</li>
            <li>{t("faq.loadingDecode")}</li>
          </ul>
        </FaqItem>
        <FaqItem title={t("faq.toolsTitle")}>
          <ul>
            <li>{t("faq.toolsExport")}</li>
            <li>{t("faq.toolsSleepTimer")}</li>
          </ul>
        </FaqItem>
        <FaqItem title={t("faq.offlineTitle")}>
          <p>
            <Trans
              i18nKey="faq.offlineBody"
              components={{
                offline: <a href="/offline/" target="_blank" onClick={() => trackEvent("open_pwa", { ui_source: "faq" })}>Forever Jukebox Offline app</a>,
                play: <a href={PLAY_STORE_URL} target="_blank" rel="noreferrer">Google Play</a>,
              }}
            />
          </p>
          <p>
            <Trans
              i18nKey="faq.offlineAndroid"
              values={{ server: window.location.origin }}
              components={{
                releases: <a href={ANDROID_RELEASES_URL} target="_blank" rel="noreferrer">GitHub Releases</a>,
                server: <code className="faq-server-url" />,
              }}
            />
          </p>
        </FaqItem>
      </div>
      <div
        className={subtab === "whats-new" ? "faq faq-updates" : "faq faq-updates hidden"}
        id="faq-whats-new-panel"
      >
        {/* What's New is intentionally hardcoded English, not i18n tokens: it's a
            high-churn changelog that is never translated (untranslated tokens would
            just force a locale-completeness exemption). Adding a new entry is a plain
            JSX edit here. Keep the FAQ above fully tokenized. */}
        <h4>December 2026</h4>
        <ul>
          <li>
            The Jukebox now <strong>lights up the upcoming jump</strong> before it happens. Turn it off in Tuning.
          </li>
          <li>
            New <strong>Spectrum bars</strong> toggle on the Listen screen: live frequency bars behind the Jukebox visualization.
          </li>
          <li>
            The <strong>Spiral</strong> visualization is back.
          </li>
          <li>
            Add <strong>search results</strong> to your playlist without switching tracks.
          </li>
          <li>
            <strong>Favorites</strong> now load with their <strong>saved tuning</strong> wherever you pick them: Top Tracks, Trending, Recent or Search.
          </li>
          <li>
            The <strong>Listen tab</strong> now pulses in time with the music while you browse other tabs.
          </li>
        </ul>

        <h4>November 2026</h4>
        <ul>
          <li>
            New <strong>Custom anchor editor</strong> in Extras: drag where the anchor jump starts and lands, with a match score and a Snap button to land on the best beat.
          </li>
          <li>
            The <strong>Classic</strong> visualization moves closer to its roots: beats are tiles colored by their musical timbre that grow as they replay.
          </li>
          <li>
            <strong>Hover</strong> on a beat in any visualization to preview it and see where it can jump.
          </li>
          <li>
            New tracks now analyze more than <strong>twice as fast</strong> as before.
          </li>
        </ul>

        <h4>October 2026</h4>
        <ul>
          <li>
            New <strong>Wub Machine</strong> play mode — a dubstep remix of any track, built right in your browser.
          </li>
          <li>
            New <strong>Instrumental</strong> remix toy in Extras — removes vocals right in your browser. Desktop browsers with WebGPU only; first use downloads a 67 MB model.
          </li>
        </ul>

        <h4>September 2026</h4>
        <ul>
          <li>
            New <strong>Report track</strong> flag on the Listen screen — flag a track that's the wrong song/version, so the instance admin can review it.
          </li>
          <li>
            <strong>Continue listening</strong> — pick up the last played track from your last visit right from the Listen screen.
          </li>
        </ul>

        <h4>August 2026</h4>
        <ul>
          <li>
            There is now a native <strong>Android app</strong> —{" "}
            <a href={PLAY_STORE_URL} target="_blank" rel="noreferrer">get it on Google Play</a>. A full build that can also connect to a Forever Jukebox server is available from{" "}
            <a href={ANDROID_RELEASES_URL} target="_blank" rel="noreferrer">GitHub Releases</a> (manual install). On every other platform, the offline app still installs straight from your browser.
          </li>
          <li>
            New <strong>Report a bug</strong> option in Settings — send feedback or bug reports without leaving the app.
          </li>
          <li>
            Favorited tracks now show a <strong>modified indicator</strong> near the star icon when current tuning options have changed from the saved tuning.
          </li>
        </ul>

        <h4>July 2026</h4>
        <p>July community feature request extravaganza — all suggested by you:</p>
        <ul>
          <li>
            Added <strong>left/right panning</strong> to the Autocanonizer, providing more control over the stereo field.
          </li>
          <li>
            YouTube sources now show <strong>video thumbnails</strong> (click the popup icon).
          </li>
          <li>
            Added a <strong>velocity</strong> control for nudging playback speed, plus <strong>Ctrl+freeze</strong> to lock onto the current beat.
          </li>
          <li>
            New <strong>minimum branch length slider</strong> — filter out short jumps for longer runs before the Jukebox branches.
          </li>
          <li>
            Nightcore, Daycore and Vaporwave Audio Modes now have an <strong>intensity slider</strong> — dial the effect anywhere from 50% to 150%.
          </li>
          <li>
            Added <strong>translations</strong>: German and Spanish now available in Settings.
          </li>
        </ul>

        <h4>June 2026</h4>
        <ul>
          <li>
            A few more Audio Mode options introduced on the Extras menu: <strong>8-bit, Underwater, Cathedral</strong>
          </li>
          <li>
            <strong>Favorites search &amp; sorting</strong> added, maximum saved favorites bumped to 150 tracks.
          </li>
          <li>
            Added local <strong>Playlists</strong>: queue up to 10 tracks, then skip between them from the Listen screen. More info in the FAQ.
          </li>
        </ul>

        <h4>May 2026</h4>
        <ul>
          <li>
            Added <strong>More Cowbell</strong> and <strong>Swing</strong> remix toys to Extras, giving beat-aware ways to reshape tracks while the Jukebox plays.
          </li>
          <li>
            Offline App (PWA) can now <strong>export audio</strong> with any actively selected Audio Mode.
          </li>
          <li>
            Implemented <strong>custom anchor branches</strong>: select a backward branch and press A to make it the forced anchor jump.
          </li>
          <li>
            Added a <strong>sleep timer</strong> to the Tuning/Extras dialog.
          </li>
        </ul>

        <h4>April 2026</h4>
        <ul>
          <li>
            Added a <strong>What's New</strong> section (you are here)!
          </li>
          <li>
            Added <strong>SoundCloud</strong> and <strong>Bandcamp</strong> support via Upload by URL.
          </li>
          <li>
            <strong>Extras</strong> menu added (press E on the Listen screen or access in the tuning menu) for experimental features.
          </li>
          <li>
            Added highly requested <strong>nightcore</strong>, <strong>daycore</strong>, &amp; other <strong>Audio Mode</strong> options to the Extras menu.
          </li>
        </ul>

        <h4>March 2026</h4>
        <ul>
          <li>
            <strong>Branch stats</strong> toggle was added to provide helpful data points like direction, timing, &amp; match percentage.
          </li>
          <li>
            <strong>Bring It Home mode</strong> (press H on your keyboard to toggle) was added for a more linear playback option that finishes the track cleanly.
          </li>
        </ul>

        <h4>February 2026</h4>
        <ul>
          <li>
            The <strong>Offline App</strong> (PWA) launched, making it possible to analyze and play tracks directly - without an internet connection.
          </li>
          <li>
            <strong>Recently Played</strong> and <strong>Trending</strong> discovery lists were added.
          </li>
          <li>
            A new <strong>Arc visualization</strong> replaced the Spiral view.
          </li>
        </ul>

        <h4>January 2026</h4>
        <ul>
          <li>
            Happy new year! Site <strong>launched</strong> on the first of the year.
          </li>
          <li>
            <strong>Favorites</strong> feature added, along with <strong>Favorites Sync</strong> so saved tracks can travel between sessions &amp; devices.
          </li>
          <li>
            Support was added for <strong>user uploads</strong> and manually added <strong>YouTube links</strong>.
          </li>
          <li>
            <strong>Autocanonizer mode</strong> was added as a new playback option.
          </li>
        </ul>
      </div>
    </section>
  );
}
