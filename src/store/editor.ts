import { create } from 'zustand';
import type { Clip, MediaAsset, Project, Snapshot, Track } from '../types';
import {
  addClips,
  clipEnd,
  clipsAt,
  createEmptyProject,
  findFreeTrack,
  getTrack,
  mainTrackIndex,
  packMainIfMagnet,
  placeClips,
  projectDuration,
  removeClips,
  removeEmptyTracks,
  splitClip,
  type DropTarget,
} from '../core/timeline';
import { createClipFromAsset, createTextClip, TEXT_PRESETS, type TextPreset } from '../core/clips';
import { clamp, uid } from '../utils';

export type LeftTab = 'media' | 'audio' | 'text' | 'record';

export interface RecordingState {
  phase: 'countdown' | 'recording' | 'processing';
  countdown: number;
  start: number;
  elapsed: number;
  peaks: number[];
}

export interface ToastMsg {
  id: string;
  text: string;
  type: 'info' | 'success' | 'error';
}

interface CommitOpts {
  /** coalesce consecutive commits with the same key (e.g. slider drags) */
  key?: string;
  selection?: string[];
}

export interface EditorState {
  project: Project;
  assets: Record<string, MediaAsset>;
  assetOrder: string[];
  selection: string[];
  currentTime: number;
  playing: boolean;
  pxPerSec: number;
  magnet: boolean;
  snapping: boolean;
  past: Snapshot[];
  future: Snapshot[];
  lastCommitKey: string | null;
  lastCommitAt: number;
  recording: RecordingState | null;
  recordPanelOpen: boolean;
  leftTab: LeftTab;
  toasts: ToastMsg[];
  saveStatus: 'idle' | 'saving' | 'saved';
  exporting: { progress: number; kind: 'video' | 'audio' } | null;
  clipboard: Clip[];
  scrollLeft: number;
  viewportWidth: number;
  loaded: boolean;

  // generic
  commit: (fn: (p: Project) => Project, opts?: CommitOpts) => void;
  /** push a checkpoint for an interaction that will call `mutate` repeatedly */
  checkpoint: () => void;
  mutate: (fn: (p: Project) => Project) => void;
  undo: () => void;
  redo: () => void;
  loadProject: (project: Project, assets: MediaAsset[]) => void;
  resetProject: () => void;

  // assets
  addAsset: (a: MediaAsset) => void;
  updateAsset: (id: string, patch: Partial<MediaAsset>) => void;
  removeAsset: (id: string) => void;

  // selection & view
  select: (ids: string[], additive?: boolean) => void;
  setCurrentTime: (t: number) => void;
  setPxPerSec: (v: number) => void;
  setLeftTab: (t: LeftTab) => void;
  setScroll: (scrollLeft: number, viewportWidth: number) => void;
  toast: (text: string, type?: ToastMsg['type']) => void;
  dismissToast: (id: string) => void;

  // timeline ops
  addAssetToTimeline: (assetId: string, opts?: { start?: number; target?: DropTarget }) => string | undefined;
  addText: (preset?: TextPreset, opts?: { start?: number; target?: DropTarget }) => void;
  splitAtPlayhead: () => void;
  deleteSelected: () => void;
  updateClip: (id: string, patch: Partial<Clip>, opts?: CommitOpts) => void;
  updateTrack: (id: string, patch: Partial<Track>) => void;
  copySelected: () => void;
  paste: () => void;
  duplicateSelected: () => void;
  setMagnet: (v: boolean) => void;
  setSnapping: (v: boolean) => void;
  updateProjectSettings: (patch: Partial<Pick<Project, 'name' | 'width' | 'height' | 'background' | 'fps'>>, opts?: CommitOpts) => void;
}

const HISTORY_LIMIT = 150;

export const useEditor = create<EditorState>((set, get) => {
  const snapshot = (): Snapshot => ({ project: get().project, selection: get().selection });

  const pushHistory = (opts?: CommitOpts) => {
    const s = get();
    const now = Date.now();
    if (opts?.key && s.lastCommitKey === opts.key && now - s.lastCommitAt < 1200) {
      set({ lastCommitAt: now });
      return;
    }
    const past = [...s.past, snapshot()];
    if (past.length > HISTORY_LIMIT) past.shift();
    set({ past, future: [], lastCommitKey: opts?.key ?? null, lastCommitAt: now });
  };

  return {
    project: createEmptyProject(),
    assets: {},
    assetOrder: [],
    selection: [],
    currentTime: 0,
    playing: false,
    pxPerSec: 40,
    magnet: true,
    snapping: true,
    past: [],
    future: [],
    lastCommitKey: null,
    lastCommitAt: 0,
    recording: null,
    recordPanelOpen: false,
    leftTab: 'media',
    toasts: [],
    saveStatus: 'idle',
    exporting: null,
    clipboard: [],
    scrollLeft: 0,
    viewportWidth: 1000,
    loaded: false,

    commit: (fn, opts) => {
      const before = get().project;
      const after = fn(before);
      if (after === before && !opts?.selection) return;
      pushHistory(opts);
      const validIds = new Set(after.clips.map((c) => c.id));
      const selection = (opts?.selection ?? get().selection).filter((id) => validIds.has(id));
      set({ project: after, selection });
    },
    checkpoint: () => pushHistory(),
    mutate: (fn) => set({ project: fn(get().project) }),
    undo: () => {
      const s = get();
      if (!s.past.length) return;
      const prev = s.past[s.past.length - 1];
      set({
        past: s.past.slice(0, -1),
        future: [snapshot(), ...s.future],
        project: prev.project,
        selection: prev.selection,
        lastCommitKey: null,
      });
    },
    redo: () => {
      const s = get();
      if (!s.future.length) return;
      const next = s.future[0];
      set({
        future: s.future.slice(1),
        past: [...s.past, snapshot()],
        project: next.project,
        selection: next.selection,
        lastCommitKey: null,
      });
    },
    loadProject: (project, assets) => {
      const map: Record<string, MediaAsset> = {};
      for (const a of assets) map[a.id] = a;
      set({
        project,
        assets: map,
        assetOrder: assets.sort((a, b) => a.createdAt - b.createdAt).map((a) => a.id),
        past: [],
        future: [],
        selection: [],
        currentTime: 0,
        loaded: true,
      });
    },
    resetProject: () =>
      set({ project: createEmptyProject(), assets: {}, assetOrder: [], past: [], future: [], selection: [], currentTime: 0 }),

    addAsset: (a) => set((s) => ({ assets: { ...s.assets, [a.id]: a }, assetOrder: [...s.assetOrder, a.id] })),
    updateAsset: (id, patch) =>
      set((s) => (s.assets[id] ? { assets: { ...s.assets, [id]: { ...s.assets[id], ...patch } } } : {})),
    removeAsset: (id) => {
      const s = get();
      const used = s.project.clips.filter((c) => c.assetId === id).map((c) => c.id);
      if (used.length) s.commit((p) => removeClips(p, used, s.magnet));
      const assets = { ...get().assets };
      delete assets[id];
      set({ assets, assetOrder: get().assetOrder.filter((x) => x !== id) });
    },

    select: (ids, additive) => {
      if (!additive) return set({ selection: ids });
      const cur = new Set(get().selection);
      for (const id of ids) {
        if (cur.has(id)) cur.delete(id);
        else cur.add(id);
      }
      set({ selection: [...cur] });
    },
    setCurrentTime: (t) => set({ currentTime: Math.max(0, t) }),
    setPxPerSec: (v) => set({ pxPerSec: clamp(v, 2, 600) }),
    setLeftTab: (t) => set({ leftTab: t }),
    setScroll: (scrollLeft, viewportWidth) => set({ scrollLeft, viewportWidth }),
    toast: (text, type = 'info') => {
      const id = uid('t');
      set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, type }] }));
      setTimeout(() => get().dismissToast(id), 3200);
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    addAssetToTimeline: (assetId, opts) => {
      const s = get();
      const asset = s.assets[assetId];
      if (!asset || asset.error) return;
      const p = s.project;
      const main = p.tracks[mainTrackIndex(p)];
      let start = opts?.start;
      let target = opts?.target;
      if (!target) {
        if (asset.kind === 'audio') {
          start = start ?? s.currentTime;
          const clipLen = asset.duration || 1;
          const free = findFreeTrack(p, 'audio', start, start + clipLen);
          target = free ? { type: 'track', trackId: free.id } : { type: 'newTrack', index: p.tracks.length };
        } else {
          // like CapCut: "+" appends to the main track (at end) when magnet on, else at playhead
          start = start ?? (s.magnet ? projectDurationOfTrack(p, main.id) : s.currentTime);
          target = { type: 'track', trackId: main.id };
        }
      }
      const clip = createClipFromAsset(asset, start ?? 0);
      s.commit((proj) => addClips(proj, [clip], [target!], s.magnet), { selection: [clip.id] });
      return clip.id;
    },
    addText: (preset = TEXT_PRESETS[0], opts) => {
      const s = get();
      const start = opts?.start ?? s.currentTime;
      const clip = createTextClip(preset, start, s.project.height);
      let target = opts?.target;
      if (!target) {
        const free = findFreeTrack(s.project, 'text', start, start + clip.duration);
        target = free ? { type: 'track', trackId: free.id } : { type: 'newTrack', index: 0 };
      }
      s.commit((p) => addClips(p, [clip], [target!], s.magnet), { selection: [clip.id] });
    },
    splitAtPlayhead: () => {
      const s = get();
      const t = s.currentTime;
      let targets = s.selection.length
        ? s.project.clips.filter((c) => s.selection.includes(c.id))
        : clipsAt(s.project, t).filter((c) => getTrack(s.project, c.trackId)?.main);
      targets = targets.filter((c) => !getTrack(s.project, c.trackId)?.locked && c.start < t && clipEnd(c) > t);
      if (!targets.length) {
        s.toast('播放头处没有可分割的片段', 'info');
        return;
      }
      const newSel: string[] = [];
      s.commit((p) => {
        let proj = p;
        for (const c of targets) {
          const r = splitClip(proj, c.id, t);
          proj = r.project;
          if (r.newId) newSel.push(r.newId);
        }
        return proj;
      });
      if (s.selection.length) set({ selection: newSel });
    },
    deleteSelected: () => {
      const s = get();
      const ids = s.selection.filter((id) => {
        const c = s.project.clips.find((x) => x.id === id);
        return c && !getTrack(s.project, c.trackId)?.locked;
      });
      if (!ids.length) return;
      s.commit((p) => removeClips(p, ids, s.magnet), { selection: [] });
    },
    updateClip: (id, patch, opts) => {
      const s = get();
      s.commit(
        (p) => {
          const idx = p.clips.findIndex((c) => c.id === id);
          if (idx < 0) return p;
          const clips = [...p.clips];
          clips[idx] = { ...clips[idx], ...patch };
          return { ...p, clips };
        },
        { key: opts?.key ? `${opts.key}:${id}` : undefined },
      );
    },
    updateTrack: (id, patch) => {
      get().commit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
    },
    copySelected: () => {
      const s = get();
      const clips = s.project.clips.filter((c) => s.selection.includes(c.id));
      if (clips.length) {
        set({ clipboard: clips });
        s.toast(`已复制 ${clips.length} 个片段`);
      }
    },
    paste: () => {
      const s = get();
      if (!s.clipboard.length) return;
      const minStart = Math.min(...s.clipboard.map((c) => c.start));
      const t = s.currentTime;
      const clones = s.clipboard
        .filter((c) => getTrack(s.project, c.trackId) || true)
        .map((c) => ({ ...c, id: uid('clip'), start: t + (c.start - minStart) }));
      const targets: DropTarget[] = clones.map((c, i) => {
        const orig = s.clipboard[i];
        const tr = getTrack(s.project, orig.trackId);
        if (tr && !tr.main) return { type: 'track', trackId: tr.id };
        if (tr?.main && c.kind !== 'audio' && c.kind !== 'text') {
          // paste overlay above the main track to not disturb it
          return { type: 'newTrack', index: mainTrackIndex(s.project) };
        }
        return { type: 'newTrack', index: c.kind === 'audio' ? s.project.tracks.length : 0 };
      });
      s.commit((p) => addClips(p, clones, targets, s.magnet), { selection: clones.map((c) => c.id) });
    },
    duplicateSelected: () => {
      const s = get();
      const clips = s.project.clips.filter((c) => s.selection.includes(c.id));
      if (!clips.length) return;
      const clones = clips.map((c) => ({ ...c, id: uid('clip'), start: clipEnd(c) }));
      s.commit(
        (p) =>
          placeClips(
            p,
            clones.map((c) => ({ clipId: c.id, start: c.start, target: { type: 'track', trackId: c.trackId } as DropTarget })),
            s.magnet,
            clones,
          ),
        { selection: clones.map((c) => c.id) },
      );
    },
    setMagnet: (v) => {
      set({ magnet: v });
      if (v) get().commit((p) => packMainIfMagnet(p, true));
    },
    setSnapping: (v) => set({ snapping: v }),
    updateProjectSettings: (patch, opts) => get().commit((p) => ({ ...p, ...patch }), opts),
  };
});

function projectDurationOfTrack(p: Project, trackId: string): number {
  let d = 0;
  for (const c of p.clips) if (c.trackId === trackId) d = Math.max(d, clipEnd(c));
  return d;
}

export const selectDuration = (s: EditorState) => projectDuration(s.project);
export { removeEmptyTracks };
