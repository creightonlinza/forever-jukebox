import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { acquireAnalyser } from "../audio/analysisTap";
import "./SpectrumStrip.css";

const MIN_FREQ_HZ = 30;
const MAX_FREQ_HZ = 16000;
const BAR_FILL = 0.7;
const BAR_OPACITY = 0.5;
// One bar per BAR_SLOT_PX of CSS width, clamped to the bar range.
const BAR_SLOT_PX = 16;
const MIN_BARS = 24;
const MAX_BARS = 64;
// Analyser smoothing and release are per drawn frame, tuned for the 30 fps cap.
const SMOOTHING = 0.65;
// Exponent on the 0..1 bar level; above 1 it suppresses small bars.
const AMPLITUDE_CURVE = 1.4;
const RELEASE_STEP = 0.07;
// Slightly under 1000/30 so rAF jitter on a 60 Hz display does not drop to 20 fps.
const FRAME_INTERVAL_MS = 29;
// Time the loop keeps running after pause so the bars fall to zero.
const PAUSE_FADE_MS = 500;

// Inclusive FFT bin range per bar, log-spaced from MIN_FREQ_HZ to MAX_FREQ_HZ.
export function buildBarBinRanges(
  barCount: number,
  binCount: number,
  sampleRate: number,
): Array<[number, number]> {
  const nyquist = sampleRate / 2;
  const ratio = Math.min(MAX_FREQ_HZ, nyquist) / MIN_FREQ_HZ;
  const ranges: Array<[number, number]> = [];
  let prevEnd = -1;
  for (let i = 0; i < barCount; i += 1) {
    const hiFreq = MIN_FREQ_HZ * Math.pow(ratio, (i + 1) / barCount);
    const hiBin = Math.min(
      binCount - 1,
      Math.max(0, Math.round((hiFreq / nyquist) * binCount)),
    );
    // Each bar starts after the previous bar's last bin, so no bin is shared.
    const start = Math.min(binCount - 1, prevEnd + 1);
    const end = Math.max(start, hiBin);
    ranges.push([start, end]);
    prevEnd = end;
  }
  return ranges;
}

function subscribeVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

const getDocumentHidden = () => document.hidden;

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia?.(reducedMotionQuery);
  query?.addEventListener?.("change", onChange);
  return () => query?.removeEventListener?.("change", onChange);
}

const getReducedMotion = () => window.matchMedia?.(reducedMotionQuery).matches ?? false;

function useReducedMotion() {
  return useSyncExternalStore(subscribeReducedMotion, getReducedMotion);
}

// True while playing and for PAUSE_FADE_MS after a pause.
function usePlayingWithFade(running: boolean) {
  const [fading, setFading] = useState(false);
  useEffect(() => {
    if (running) {
      setFading(true);
      return;
    }
    const id = window.setTimeout(() => setFading(false), PAUSE_FADE_MS);
    return () => window.clearTimeout(id);
  }, [running]);
  return running || fading;
}

export function barCountForWidth(cssWidth: number) {
  return Math.min(MAX_BARS, Math.max(MIN_BARS, Math.round(cssWidth / BAR_SLOT_PX)));
}

type SpectrumCanvasProps = {
  // Any value that changes with the theme; the bars re-read --accent when it changes.
  theme: string;
  playing: boolean;
  // Must be stable; a new identity restarts the loop and reacquires the analyser.
  getAudioContext: () => BaseAudioContext | null;
};

// Draws the bars; holds the shared analyser only while playing and the document is visible.
function SpectrumCanvas({ theme, playing, getAudioContext }: SpectrumCanvasProps) {
  const running = usePlayingWithFade(playing);
  const hidden = useSyncExternalStore(subscribeVisibility, getDocumentHidden);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // The frame loop reads the latest theme without restarting.
  const themeRef = useRef(theme);
  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx2d = canvas?.getContext("2d") ?? null;
    if (hidden || !running || !canvas || !ctx2d) {
      return;
    }
    const audioContext = getAudioContext();
    const lease = audioContext ? acquireAnalyser(audioContext) : null;
    if (!audioContext || !lease) {
      return;
    }
    const { analyser } = lease;
    analyser.smoothingTimeConstant = SMOOTHING;
    const data = new Uint8Array(analyser.frequencyBinCount);
    let ranges: Array<[number, number]> = [];
    let levels = new Float32Array(0);
    let accentTheme = "";
    let accent = "";
    let lastDraw = -Infinity;
    let raf = 0;

    const frame = (time: number) => {
      raf = window.requestAnimationFrame(frame);
      if (time - lastDraw < FRAME_INTERVAL_MS) {
        return;
      }
      lastDraw = time;
      // Sizing here also follows devicePixelRatio changes, which fire no resize event.
      const dpr = window.devicePixelRatio || 1;
      const targetWidth = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const targetHeight = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
      }
      const bars = barCountForWidth(canvas.clientWidth);
      if (bars !== levels.length) {
        ranges = buildBarBinRanges(bars, data.length, audioContext.sampleRate);
        levels = new Float32Array(bars);
      }
      if (accentTheme !== themeRef.current) {
        accentTheme = themeRef.current;
        accent = getComputedStyle(canvas).getPropertyValue("--accent").trim();
      }
      analyser.getByteFrequencyData(data);
      const w = canvas.width;
      const h = canvas.height;
      ctx2d.clearRect(0, 0, w, h);
      ctx2d.globalAlpha = BAR_OPACITY;
      ctx2d.fillStyle = accent;
      const slot = w / levels.length;
      const barWidth = Math.max(1, slot * BAR_FILL);
      for (let i = 0; i < levels.length; i += 1) {
        const [start, end] = ranges[i];
        let peak = 0;
        for (let b = start; b <= end; b += 1) {
          peak = Math.max(peak, data[b]);
        }
        const target = peak / 255;
        // Fast attack, slow release.
        levels[i] = target > levels[i] ? target : Math.max(target, levels[i] - RELEASE_STEP);
        const barHeight = Math.min(h, Math.pow(levels[i], AMPLITUDE_CURVE) * h);
        if (barHeight < 1) {
          continue;
        }
        ctx2d.fillRect(i * slot + (slot - barWidth) / 2, h - barHeight, barWidth, barHeight);
      }
    };
    raf = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(raf);
      lease.release();
      ctx2d.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [hidden, running, getAudioContext]);

  return (
    <canvas
      ref={canvasRef}
      id="audio-visualizer"
      className="audio-visualizer"
      aria-hidden="true"
    />
  );
}

type SpectrumStripProps = SpectrumCanvasProps & {
  // Enabled, jukebox mode and the viz shown; reduced motion is checked here.
  active: boolean;
};

// Spectrum strip behind the bottom of the jukebox viz; mounts nothing while inactive.
export function SpectrumStrip({ active, ...canvasProps }: SpectrumStripProps) {
  const reducedMotion = useReducedMotion();
  return active && !reducedMotion ? <SpectrumCanvas {...canvasProps} /> : null;
}

// Spectrum on/off beside the layout select; hidden under reduced motion.
export function SpectrumToggle({
  pressed,
  label,
  disabled,
  onToggle,
}: {
  pressed: boolean;
  label: string;
  disabled?: boolean;
  onToggle: () => void;
}) {
  if (useReducedMotion()) {
    return null;
  }
  return (
    <button
      type="button"
      id="audio-visualizer-toggle"
      className="spectrum-toggle"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onToggle}
    >
      <span className="material-symbols-outlined spectrum-icon" aria-hidden="true">
        equalizer
      </span>
    </button>
  );
}
