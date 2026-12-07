import type { Project, Track } from '../../types';
import { clampNewTrackIndex, canPlaceOn, type DropTarget } from '../../core/timeline';
import type { ClipKind, TrackKind } from '../../types';

export const HEADER_W = 132;
export const PAD = 16;
export const RULER_H = 28;
export const TOP_ZONE = 18;
export const GAP = 6;
export const BOTTOM_ZONE = 80;

export function trackHeight(t: Track): number {
  if (t.main) return 64;
  if (t.kind === 'video') return 52;
  if (t.kind === 'audio') return 46;
  return 30;
}

export interface RowLayout {
  track: Track | null; // null = temporary recording lane
  id: string;
  top: number;
  height: number;
}

export function layoutRows(tracks: Track[], extraRecLane: boolean): { rows: RowLayout[]; height: number } {
  const rows: RowLayout[] = [];
  let y = TOP_ZONE;
  for (const t of tracks) {
    const h = trackHeight(t);
    rows.push({ track: t, id: t.id, top: y, height: h });
    y += h + GAP;
  }
  if (extraRecLane) {
    rows.push({ track: null, id: '__rec', top: y, height: 46 });
    y += 46 + GAP;
  }
  return { rows, height: y + BOTTOM_ZONE };
}

export function trackKindOf(kind: ClipKind): TrackKind {
  return kind === 'audio' ? 'audio' : kind === 'text' ? 'text' : 'video';
}

export interface TargetResult {
  target: DropTarget;
  /** y of insertion line (for new tracks) */
  lineY: number | null;
  /** row index the ghost shows in (for existing tracks) */
  rowIndex: number | null;
}

/** Determine where a clip of `kind` would land for a pointer at y (relative to rows container). */
export function computeTarget(p: Project, rows: RowLayout[], y: number, kind: ClipKind): TargetResult {
  const tk = trackKindOf(kind);
  const realRows = rows.filter((r) => r.track);
  const mkNew = (idx: number): TargetResult => {
    const ci = clampNewTrackIndex(p, tk, idx);
    let lineY: number;
    if (ci < realRows.length) lineY = realRows[ci].top - GAP / 2;
    else {
      const last = realRows[realRows.length - 1];
      lineY = last ? last.top + last.height + GAP / 2 : TOP_ZONE;
    }
    return { target: { type: 'newTrack', index: ci }, lineY, rowIndex: null };
  };
  if (!realRows.length || y < realRows[0].top) return mkNew(0);
  for (let i = 0; i < realRows.length; i++) {
    const r = realRows[i];
    if (y >= r.top && y < r.top + r.height) {
      if (canPlaceOn(r.track!, kind) && !r.track!.locked) return { target: { type: 'track', trackId: r.track!.id }, lineY: null, rowIndex: rows.indexOf(r) };
      // incompatible track: try nearest compatible neighbour first
      const mid = r.top + r.height / 2;
      return mkNew(y < mid ? i : i + 1);
    }
    const next = realRows[i + 1];
    if (next && y >= r.top + r.height && y < next.top) return mkNew(i + 1);
  }
  return mkNew(realRows.length);
}

export function rulerStep(pps: number): { major: number; minor: number } {
  const steps = [1 / 30, 2 / 30, 5 / 30, 10 / 30, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200];
  const minPx = 90;
  for (const s of steps) {
    if (s * pps >= minPx) {
      const minorDiv = s >= 60 ? 6 : s === 15 ? 3 : s < 1 ? (s <= 2 / 30 ? 1 : 5) : s === 2 ? 4 : s === 30 ? 6 : 5;
      return { major: s, minor: s / minorDiv };
    }
  }
  return { major: 1200, minor: 200 };
}
