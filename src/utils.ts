export const PEAKS_PER_SEC = 100;
export const MIN_CLIP_DURATION = 0.1;
export const DEFAULT_IMAGE_DURATION = 5;
export const DEFAULT_TEXT_DURATION = 3;

let counter = 0;
export function uid(prefix = 'id'): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}${counter.toString(36)}`;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/** hh:mm:ss:ff */
export function formatTimecode(t: number, fps = 30): string {
  if (!isFinite(t) || t < 0) t = 0;
  const totalFrames = Math.round(t * fps);
  const ff = totalFrames % fps;
  const totalSec = Math.floor(totalFrames / fps);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const p = (n: number) => n.toString().padStart(2, '0');
  return `${p(hh)}:${p(mm)}:${p(ss)}:${p(ff)}`;
}

/** short label: mm:ss or m:ss.f */
export function formatDuration(t: number): string {
  if (!isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export function formatRulerLabel(t: number, step: number, fps = 30): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const base = `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  if (step < 1) {
    const f = Math.round((t - Math.floor(t)) * fps);
    if (f !== 0) return `${f}f`;
  }
  return base;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
