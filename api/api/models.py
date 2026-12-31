"""API response models."""

from __future__ import annotations

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, computed_field, field_validator
from typing import Literal

from .utils import clean_track_text

FAVORITE_ID_MAX_LENGTH = 200


class JobBase(BaseModel):
    id: str
    source_id: str | None = None
    source_provider: str | None = None
    created_at: str | None = None


class JobProgress(JobBase):
    status: Literal["queued", "downloading", "processing"]
    progress: int | None = None
    message: str | None = None


class JobError(JobBase):
    status: Literal["failed"]
    error: str | None = None
    error_code: str | None = None


class JobComplete(JobBase):
    status: Literal["complete"]
    result: dict[str, object]
    progress: int | None = None


class SearchItem(BaseModel):
    id: str
    title: str
    duration: int


class SearchResponse(BaseModel):
    items: list[SearchItem]


class SpotifyItem(BaseModel):
    id: str | None = None
    name: str | None = None
    artist: str | None = None
    duration: int
    image: str | None = None
    job_id: str | None = None
    source_provider: str | None = None


class SpotifySearchResponse(BaseModel):
    items: list[SpotifyItem]


class TopSongItem(BaseModel):
    id: str | None = None
    source_id: str | None = None
    source_provider: str | None = None
    title: str | None = None
    artist: str | None = None
    play_count: int | None = None


class TopSongsResponse(BaseModel):
    items: list[TopSongItem]


class RecentSongsResponse(BaseModel):
    items: list[TopSongItem]


class TrackReportRequest(BaseModel):
    reason: Literal["wrong_track", "bad_audio", "other"]


class ReportedTrackItem(BaseModel):
    id: str
    title: str | None = None
    artist: str | None = None
    source_provider: str | None = None
    reason: str
    reported_at: str


class ReportedTracksResponse(BaseModel):
    items: list[ReportedTrackItem]


class PlayCountResponse(BaseModel):
    id: str
    play_count: int


class PlayCountUpdate(BaseModel):
    play_count: int


# Vetted windows only: a free-form value here would be one typo from a near-total sweep.
CleanupWindowDays = Literal[180, 365, 730]


class StorageCleanupRequest(BaseModel):
    dry_run: bool = True
    confirm: str | None = None
    days: CleanupWindowDays = 365
    # Restricts cleanup to never-opened tracks; `days` then does not apply.
    zero_plays_only: bool = False


class StorageCleanupCandidateItem(BaseModel):
    job_id: str
    provider: str
    source_id: str | None = None
    source_url: str | None = None
    title: str | None = None
    artist: str | None = None
    play_count: int
    updated_at: str


class StorageCleanupError(BaseModel):
    job_id: str
    error: str


class StorageCleanupResponse(BaseModel):
    dry_run: bool
    days: int
    zero_play_days: int
    zero_plays_only: bool
    candidate_jobs: int
    candidate_bytes: int
    candidates: list[StorageCleanupCandidateItem]
    orphaned_favorites: int
    deleted_jobs: int
    freed_bytes: int
    pruned_favorites: int
    failed_jobs: int
    errors: list[StorageCleanupError]


class AnalysisStartResponse(BaseModel):
    id: str
    status: Literal["queued", "downloading"]
    source_id: str | None = None
    source_provider: str | None = None
    progress: int | None = None
    message: str | None = None
    delete_token: str | None = None


class TrackTextRequest(BaseModel):
    title: str | None = None
    artist: str | None = None

    _clean = field_validator("title", "artist", mode="before")(clean_track_text)


class AnalysisYoutubeRequest(TrackTextRequest):
    youtube_id: str = Field(min_length=1)


class AnalysisUrlRequest(TrackTextRequest):
    url: str = Field(min_length=1)


class AppConfigResponse(BaseModel):
    allow_user_upload: bool
    allow_user_url: bool
    allow_favorites_sync: bool = False
    allow_track_reports: bool = False
    max_upload_size: int | None = None
    allowed_upload_exts: list[str] | None = None
    max_track_length: float | None = None
    max_favorites: int
    hosted_by_name: str | None = None
    hosted_by_url: str | None = None
    feedback_form: str | None = None


class FavoriteTrack(BaseModel):
    jobId: str = Field(
        max_length=FAVORITE_ID_MAX_LENGTH,
        validation_alias=AliasChoices("jobId", "uniqueSongId"),
    )
    title: str
    artist: str
    duration: float | None = None
    # Opaque URL-param string holding all tuning (jb, thresh, bp, am, ab, ...).
    tuningParams: str | None = None
    # Play mode the track was favorited in; absent/None on legacy favorites,
    # which predate autocanonizer favorites and are treated as jukebox.
    playMode: Literal["jukebox", "autocanonizer", "wubmachine"] | None = None

    # The model enumerates every field the client persists, so unknown keys are
    # dropped rather than stored verbatim. Adding a new favorite field requires
    # adding it here too (it will otherwise be silently discarded on sync).
    model_config = ConfigDict(extra="ignore")

    _clean = field_validator("title", "artist", mode="before")(clean_track_text)

    # Installed Android versions require the job id under this name. Sent in replies, not stored.
    @computed_field
    @property
    def uniqueSongId(self) -> str:
        return self.jobId


class FavoritesSyncRequest(BaseModel):
    favorites: list[FavoriteTrack]


class FavoritesSyncResponse(BaseModel):
    code: str
    count: int
    favorites: list[FavoriteTrack] | None = None


class FavoritesSyncPayload(BaseModel):
    favorites: list[FavoriteTrack]
