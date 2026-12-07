import type { Clip, ClipKind, MediaAsset, Project, Track, TrackKind } from '../types';
import { MIN_CLIP_DURATION, uid } from '../utils';

const EPS = 1e-6;

export const clipEnd = (c: Clip) => c.start + c.duration;

export function trackKindFor(kind: ClipKind): TrackKind {
  if (kind === 'audio') return 'audio';
  if (kind === 'text') return 'text';
  return 'video';
}

export function canPlaceOn(track: Track, kind: ClipKind): boolean {
  return track.kind === trackKindFor(kind);
}

export function createTrack(kind: TrackKind, extra: Partial<Track> = {}): Track {
  return { id: uid('trk'), kind, muted: false, hidden: false, locked: false, ...extra };
}

export function createEmptyProject(): Project {
  return {
    id: uid('prj'),
    name: '未命名草稿',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    tracks: [createTrack('video', { main: true })],
    clips: [],
  };
}

export function mainTrackIndex(p: Project): number {
  const i = p.tracks.findIndex((t) => t.main);
  return i < 0 ? 0 : i;
}

export function getTrack(p: Project, id: string): Track | undefined {
  return p.tracks.find((t) => t.id === id);
}

export function trackClips(p: Project, trackId: string, ignore?: Set<string>): Clip[] {
  return p.clips
    .filter((c) => c.trackId === trackId && !(ignore && ignore.has(c.id)))
    .sort((a, b) => a.start - b.start);
}

export function projectDuration(p: Project): number {
  let d = 0;
  for (const c of p.clips) d = Math.max(d, clipEnd(c));
  return d;
}

export function overlaps(a0: number, a1: number, b0: number, b1: number): boolean {
  return a0 < b1 - EPS && b0 < a1 - EPS;
}

export function isRangeFree(p: Project, trackId: string, start: number, end: number, ignore?: Set<string>): boolean {
  return !p.clips.some((c) => c.trackId === trackId && !(ignore && ignore.has(c.id)) && overlaps(start, end, c.start, clipEnd(c)));
}

/** the maximum timeline duration a clip may have given its source media */
export function maxDurationFor(clip: Clip, asset?: MediaAsset): number {
  if (clip.kind === 'image' || clip.kind === 'text' || !asset || !asset.duration) return Infinity;
  return Math.max(MIN_CLIP_DURATION, (asset.duration - clip.inPoint) / clip.speed);
}

/** clamp an index for inserting a new track of a given kind: audio below main, visual above/at main */
export function clampNewTrackIndex(p: Project, kind: TrackKind, index: number): number {
  const m = mainTrackIndex(p);
  if (kind === 'audio') return Math.max(m + 1, Math.min(index, p.tracks.length));
  return Math.max(0, Math.min(index, m));
}

export function insertTrack(p: Project, track: Track, index?: number): Project {
  const idx = clampNewTrackIndex(p, track.kind, index ?? (track.kind === 'audio' ? p.tracks.length : 0));
  const tracks = [...p.tracks];
  tracks.splice(idx, 0, track);
  return { ...p, tracks };
}

/** remove non-main tracks without clips */
export function removeEmptyTracks(p: Project, keep?: Set<string>): Project {
  const used = new Set(p.clips.map((c) => c.trackId));
  const tracks = p.tracks.filter((t) => t.main || used.has(t.id) || (keep && keep.has(t.id)));
  return tracks.length === p.tracks.length ? p : { ...p, tracks };
}

/** pack clips of a track contiguously from 0 in order of start */
export function packTrack(p: Project, trackId: string): Project {
  const clips = trackClips(p, trackId);
  let t = 0;
  const moved = new Map<string, number>();
  for (const c of clips) {
    if (Math.abs(c.start - t) > EPS) moved.set(c.id, t);
    t += c.duration;
  }
  if (!moved.size) return p;
  return { ...p, clips: p.clips.map((c) => (moved.has(c.id) ? { ...c, start: moved.get(c.id)! } : c)) };
}

export function packMainIfMagnet(p: Project, magnet: boolean): Project {
  if (!magnet) return p;
  const main = p.tracks[mainTrackIndex(p)];
  return main ? packTrack(p, main.id) : p;
}

/** Find an audio track that is free over [start,end]; prefer voice-over tracks. */
export function findFreeTrack(p: Project, kind: TrackKind, start: number, end: number, preferVoiceover = false): Track | undefined {
  const candidates = p.tracks.filter((t) => t.kind === kind && !t.main && !t.locked);
  if (preferVoiceover) candidates.sort((a, b) => Number(!!b.voiceover) - Number(!!a.voiceover));
  return candidates.find((t) => isRangeFree(p, t.id, start, end));
}

export type DropTarget = { type: 'track'; trackId: string } | { type: 'newTrack'; index: number };

export interface ClipMove {
  clipId: string;
  start: number;
  target: DropTarget;
}

/**
 * Place (move) clips. When a target range is occupied, a new track is created next to the
 * target. On the main track with magnet on, clips are inserted and the track is rippled.
 */
export function placeClips(p: Project, moves: ClipMove[], magnet: boolean, incoming: Clip[] = []): Project {
  const allById = new Map<string, Clip>();
  for (const c of p.clips) allById.set(c.id, c);
  for (const c of incoming) allById.set(c.id, c);
  const movingIds = new Set(moves.map((m) => m.clipId));
  let proj: Project = { ...p, clips: p.clips.filter((c) => !movingIds.has(c.id)) };
  const mainId = proj.tracks[mainTrackIndex(proj)]?.id;
  const newTrackMap = new Map<number, string>();
  const mainInserts: { clip: Clip; start: number }[] = [];

  // place in order of start so that new-track creation is stable
  const ordered = [...moves].sort((a, b) => a.start - b.start);
  for (const mv of ordered) {
    const src = allById.get(mv.clipId);
    if (!src) continue;
    const kind = trackKindFor(src.kind);
    const start = Math.max(0, mv.start);
    const end = start + src.duration;
    let trackId: string | undefined;

    if (mv.target.type === 'track') {
      const tr = getTrack(proj, mv.target.trackId);
      if (tr && canPlaceOn(tr, src.kind) && !tr.locked) {
        if (tr.id === mainId && magnet) {
          mainInserts.push({ clip: { ...src, trackId: tr.id }, start });
          continue;
        }
        if (isRangeFree(proj, tr.id, start, end)) trackId = tr.id;
        else {
          const idx = proj.tracks.findIndex((t) => t.id === tr.id);
          const nt = createTrack(kind);
          proj = insertTrack(proj, nt, kind === 'audio' ? idx + 1 : idx);
          trackId = nt.id;
        }
      } else {
        // incompatible target: put on a fresh track of the right kind
        const idx = tr ? proj.tracks.findIndex((t) => t.id === tr.id) : kind === 'audio' ? proj.tracks.length : 0;
        const free = findFreeTrack(proj, kind, start, end);
        if (free) trackId = free.id;
        else {
          const nt = createTrack(kind);
          proj = insertTrack(proj, nt, kind === 'audio' ? idx + 1 : idx);
          trackId = nt.id;
        }
      }
    } else {
      const key = mv.target.index * 10 + (kind === 'audio' ? 1 : kind === 'text' ? 2 : 0);
      const existing = newTrackMap.get(key);
      if (existing && isRangeFree(proj, existing, start, end)) trackId = existing;
      else {
        const nt = createTrack(kind);
        proj = insertTrack(proj, nt, mv.target.index);
        newTrackMap.set(key, nt.id);
        trackId = nt.id;
      }
    }
    proj = { ...proj, clips: [...proj.clips, { ...src, trackId: trackId!, start }] };
  }

  if (mainInserts.length && mainId) {
    const others = trackClips(proj, mainId);
    const list: Clip[] = [...others];
    for (const ins of mainInserts.sort((a, b) => a.start - b.start)) {
      let idx = 0;
      while (idx < list.length && list[idx].start + list[idx].duration / 2 <= ins.start + EPS) idx++;
      // positions are only for ordering; give the inserted clip a provisional start
      list.splice(idx, 0, ins.clip);
    }
    let t = 0;
    const packed = list.map((c) => {
      const nc = { ...c, start: t };
      t += c.duration;
      return nc;
    });
    proj = { ...proj, clips: [...proj.clips.filter((c) => c.trackId !== mainId), ...packed] };
  } else {
    proj = packMainIfMagnet(proj, magnet);
  }
  return removeEmptyTracks(proj);
}

/** Add brand new clips to the project (e.g. from the media library). */
export function addClips(p: Project, clips: Clip[], targets: DropTarget[], magnet: boolean): Project {
  return placeClips(
    p,
    clips.map((c, i) => ({ clipId: c.id, start: c.start, target: targets[i] ?? targets[0] })),
    magnet,
    clips,
  );
}

export function splitClip(p: Project, clipId: string, t: number): { project: Project; newId?: string } {
  const c = p.clips.find((x) => x.id === clipId);
  if (!c) return { project: p };
  if (t <= c.start + MIN_CLIP_DURATION / 2 || t >= clipEnd(c) - MIN_CLIP_DURATION / 2) return { project: p };
  const leftDur = t - c.start;
  const left: Clip = { ...c, duration: leftDur, fadeOut: 0 };
  const right: Clip = {
    ...c,
    id: uid('clip'),
    start: t,
    duration: c.duration - leftDur,
    inPoint: c.inPoint + leftDur * c.speed,
    fadeIn: 0,
  };
  return { project: { ...p, clips: p.clips.flatMap((x) => (x.id === clipId ? [left, right] : [x])) }, newId: right.id };
}

export function removeClips(p: Project, ids: string[], magnet: boolean): Project {
  const s = new Set(ids);
  let proj = { ...p, clips: p.clips.filter((c) => !s.has(c.id)) };
  proj = packMainIfMagnet(proj, magnet);
  return removeEmptyTracks(proj);
}

export interface TrimLimits {
  min: number;
  max: number;
}

/** Compute allowed range for a trim edge (in timeline seconds). */
export function trimLimits(p: Project, clip: Clip, edge: 'left' | 'right', asset: MediaAsset | undefined, magnet: boolean): TrimLimits {
  const track = getTrack(p, clip.trackId);
  const rippleTrack = !!(track?.main && magnet);
  const siblings = trackClips(p, clip.trackId).filter((c) => c.id !== clip.id);
  const end = clipEnd(clip);
  if (edge === 'left') {
    let min = 0;
    if (clip.kind === 'video' || clip.kind === 'audio') min = Math.max(min, clip.start - clip.inPoint / clip.speed);
    if (!rippleTrack) {
      for (const s of siblings) if (clipEnd(s) <= clip.start + EPS) min = Math.max(min, clipEnd(s));
    }
    return { min, max: end - MIN_CLIP_DURATION };
  }
  let max = clip.start + maxDurationFor(clip, asset);
  if (!rippleTrack) {
    for (const s of siblings) if (s.start >= end - EPS) max = Math.min(max, s.start);
  }
  return { min: clip.start + MIN_CLIP_DURATION, max };
}

export function trimClip(p: Project, clipId: string, edge: 'left' | 'right', time: number, asset: MediaAsset | undefined, magnet: boolean): Project {
  const c = p.clips.find((x) => x.id === clipId);
  if (!c) return p;
  const lim = trimLimits(p, c, edge, asset, magnet);
  const t = Math.min(lim.max, Math.max(lim.min, time));
  let nc: Clip;
  if (edge === 'left') {
    const delta = t - c.start;
    nc = { ...c, start: t, duration: c.duration - delta, inPoint: Math.max(0, c.inPoint + delta * c.speed) };
  } else {
    nc = { ...c, duration: t - c.start };
  }
  nc.fadeIn = Math.min(nc.fadeIn, nc.duration);
  nc.fadeOut = Math.min(nc.fadeOut, nc.duration);
  let proj = { ...p, clips: p.clips.map((x) => (x.id === clipId ? nc : x)) };
  const tr = getTrack(proj, c.trackId);
  if (tr?.main) proj = packMainIfMagnet(proj, magnet);
  return proj;
}

/** change speed keeping the source range; returns the new project */
export function setClipSpeed(p: Project, clipId: string, speed: number, asset: MediaAsset | undefined, magnet: boolean): Project {
  const c = p.clips.find((x) => x.id === clipId);
  if (!c || c.kind === 'image' || c.kind === 'text') return p;
  const sourceLen = c.duration * c.speed;
  let duration = sourceLen / speed;
  if (asset?.duration) duration = Math.min(duration, (asset.duration - c.inPoint) / speed);
  let nc: Clip = { ...c, speed, duration: Math.max(MIN_CLIP_DURATION, duration) };
  let proj: Project = { ...p, clips: p.clips.map((x) => (x.id === clipId ? nc : x)) };
  const tr = getTrack(proj, c.trackId);
  if (tr?.main && magnet) return packMainIfMagnet(proj, magnet);
  // avoid overlapping the next clip on non-ripple tracks
  const next = trackClips(proj, c.trackId).find((s) => s.id !== c.id && s.start >= c.start + EPS);
  if (next && clipEnd(nc) > next.start + EPS) {
    // move this clip to a free track instead of overlapping
    proj = placeClips(proj, [{ clipId: nc.id, start: nc.start, target: { type: 'track', trackId: c.trackId } }], magnet);
  }
  return proj;
}

export function snapTime(value: number, points: number[], threshold: number): { value: number; snapped: number | null } {
  let best: number | null = null;
  let bestDist = threshold;
  for (const pt of points) {
    const d = Math.abs(pt - value);
    if (d < bestDist) {
      bestDist = d;
      best = pt;
    }
  }
  return best === null ? { value, snapped: null } : { value: best, snapped: best };
}

export function snapPoints(p: Project, exclude: Set<string>, playhead: number): number[] {
  const pts = [0, playhead];
  for (const c of p.clips) {
    if (exclude.has(c.id)) continue;
    pts.push(c.start, clipEnd(c));
  }
  return pts;
}

/** clips active at time t (start <= t < end) */
export function clipsAt(p: Project, t: number): Clip[] {
  return p.clips.filter((c) => c.start <= t + EPS && t < clipEnd(c) - EPS);
}
