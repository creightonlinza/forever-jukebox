import type { JukeboxEngine } from "@forever-jukebox/shared";
import type {
  BufferedAudioPlayer,
  JukeboxAudioMode,
} from "@forever-jukebox/shared/audio/BufferedAudioPlayer";
import type { Edge } from "@forever-jukebox/shared/types";
import type { FavoriteTrack } from "./favorites";
import type { PlaylistState } from "./playlist";
import type { AppConfig } from "./api";
import type { AutocanonizerController } from "@forever-jukebox/shared/autocanonizer/AutocanonizerController";
import type { WubMachineController } from "@forever-jukebox/shared/wubmachine/WubMachineController";
import type { JukeboxController } from "@forever-jukebox/shared/viz/JukeboxController";
import type { CowbellOverlayService } from "@forever-jukebox/shared/audio/CowbellOverlayService";
import type { PlayMode } from "@forever-jukebox/shared/constants/playback";

export type TabId = "top" | "search" | "play" | "faq";

export type AppState = {
  activeTabId: TabId;
  activeVizIndex: number;
  playMode: PlayMode;
  topSongsTab: "top" | "trending" | "recent" | "reported" | "favorites";
  searchTab: "search" | "upload";
  favorites: FavoriteTrack[];
  playlist: PlaylistState;
  favoritesSyncCode: string | null;
  playTimerMs: number;
  lastPlayStamp: number | null;
  lastBeatIndex: number | null;
  autocanonizerMainSeconds: number;
  autocanonizerOtherSeconds: number;
  autocanonizerMainPan: number;
  autocanonizerOtherPan: number;
  wubMachineSeconds: number;
  wubMachineDurationSec: number;
  vizData: ReturnType<JukeboxEngine["getVisualizationData"]>;
  isRunning: boolean;
  isPaused: boolean;
  audioLoaded: boolean;
  analysisLoaded: boolean;
  audioLoadInFlight: boolean;
  analysisPollInFlight: boolean;
  lastJobId: string | null;
  lastTrackId: string | null;
  lastSourceId: string | null;
  lastSourceProvider: string | null;
  pendingAutoFavoriteId: string | null;
  lastPlayCountedJobId: string | null;
  shiftBranching: boolean;
  freezeBeat: boolean;
  bringItHomeMode: boolean;
  branchStatsEnabled: boolean;
  jukeboxAudioMode: JukeboxAudioMode;
  audioIntensity: number;
  audioModePreparing: boolean;
  audioModeRenderToken: number;
  selectedEdge: Edge | null;
  trackDurationSec: number | null;
  trackTitle: string | null;
  trackArtist: string | null;
  deleteEligible: boolean;
  deleteEligibilityJobId: string | null;
  appConfig: AppConfig | null;
  sleepTimer: SleepTimerState;
  tuningParams: string | null;
  deletedEdgeIds: number[];
  highlightAnchorBranch: boolean;
  highlightUpcomingJump: boolean;
  customAnchorEnabled: boolean;
};

export type SleepTimerState = {
  configuredDurationMs: number | null;
  endTimeMs: number | null;
  remainingMs: number;
};

export type AppContext = {
  engine: JukeboxEngine;
  player: BufferedAudioPlayer;
  autocanonizer: AutocanonizerController | null;
  wubmachine: WubMachineController | null;
  jukebox: JukeboxController | null;
  cowbellOverlay: CowbellOverlayService;
  defaultConfig: ReturnType<JukeboxEngine["getConfig"]>;
};

export type AttachedAppContext = AppContext & {
  autocanonizer: AutocanonizerController;
  wubmachine: WubMachineController;
  jukebox: JukeboxController;
};
