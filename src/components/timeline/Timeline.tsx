import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Copy,
  Eye,
  EyeOff,
  Lock,
  Magnet,
  Maximize,
  Mic,
  Redo2,
  Scissors,
  Trash2,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
  Film,
  Type,
  AudioLines,
  Crosshair,
  X,
} from 'lucide-react';
import { useEditor } from '../../store/editor';
import { engine } from '../../engine/engine';
import { voiceRecorder } from '../../engine/recorder';
import { dragPayload } from '../../store/ui';
import { importFiles } from '../../core/media';
import { createClipFromAsset, createTextClip, TEXT_PRESETS } from '../../core/clips';
import {
  clipEnd,
  findFreeTrack,
  placeClips,
  projectDuration,
  snapPoints,
  snapTime,
  trimClip,
  type ClipMove,
  type DropTarget,
} from '../../core/timeline';
import type { Clip, ClipKind, Project } from '../../types';
import { ClipCanvas, ClipView } from './ClipView';
import { Ruler } from './Ruler';
import { GAP, HEADER_W, PAD, computeTarget, layoutRows, type RowLayout } from './geometry';
import { RecordControls } from '../RecordControls';
import { clamp } from '../../utils';

type DragState =
  | {
      type: 'move';
      primary: Clip;
      clips: Clip[];
      deltaT: number;
      result: ReturnType<typeof computeTarget>;
      snapAt: number | null;
    }
  | {
      type: 'external';
      kind: ClipKind;
      duration: number;
      name: string;
      start: number;
      result: ReturnType<typeof computeTarget>;
      snapAt: number | null;
      files?: boolean;
    }
  | { type: 'trim'; snapAt: number | null };

const ZMIN = 2;
const ZMAX = 600;
const ppsToSlider = (pps: number) => (Math.log(pps / ZMIN) / Math.log(ZMAX / ZMIN)) * 100;
const sliderToPps = (v: number) => ZMIN * Math.pow(ZMAX / ZMIN, v / 100);

export function Timeline({ height }: { height: number }) {
  const project = useEditor((s) => s.project);
  const assets = useEditor((s) => s.assets);
  const selection = useEditor((s) => s.selection);
  const pps = useEditor((s) => s.pxPerSec);
  const currentTime = useEditor((s) => s.currentTime);
  const playing = useEditor((s) => s.playing);
  const magnet = useEditor((s) => s.magnet);
  const snapping = useEditor((s) => s.snapping);
  const recording = useEditor((s) => s.recording);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const vw = useEditor((s) => s.viewportWidth);

  const scrollRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const [recOpen, setRecOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const recBtnRef = useRef<HTMLButtonElement>(null);
  const pendingScroll = useRef<number | null>(null);

  useEffect(() => {
    if (recording) setRecOpen(false);
  }, [recording]);

  useEffect(() => {
    if (!recOpen) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (popoverRef.current?.contains(t) || recBtnRef.current?.contains(t)) return;
      setRecOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRecOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [recOpen]);

  const st = useEditor.getState;
  const setDragBoth = (d: DragState | null) => {
    dragRef.current = d;
    setDrag(d);
  };

  // ---- recording lane
  const recActive = recording && recording.phase !== 'countdown';
  const recTrack = recActive
    ? findFreeTrack(project, 'audio', recording!.start, recording!.start + Math.max(0.1, recording!.elapsed), true)
    : undefined;
  const { rows, height: rowsHeight } = layoutRows(project.tracks, !!recActive && !recTrack);

  const duration = projectDuration(project);
  const contentW = Math.max(vw, HEADER_W + PAD * 2 + (Math.max(duration, recActive ? recording!.start + recording!.elapsed : 0) + 60) * pps);
  const selSet = new Set(selection);

  // ---- scroll tracking
  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    st().setScroll(el.scrollLeft, el.clientWidth);
  }, [st]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => onScroll());
    ro.observe(el);
    onScroll();
    return () => ro.disconnect();
  }, [onScroll]);

  useLayoutEffect(() => {
    if (pendingScroll.current !== null && scrollRef.current) {
      scrollRef.current.scrollLeft = Math.max(0, pendingScroll.current);
      pendingScroll.current = null;
      onScroll();
    }
  });

  // auto-follow playhead while playing
  useEffect(() => {
    if (!playing) return;
    const el = scrollRef.current;
    if (!el) return;
    const x = HEADER_W + PAD + currentTime * pps;
    const visL = el.scrollLeft + HEADER_W;
    const visR = el.scrollLeft + el.clientWidth;
    if (x > visR - 40 || x < visL) el.scrollLeft = x - HEADER_W - 60;
  }, [currentTime, playing, pps]);

  // ---- geometry helpers
  const timeAt = (clientX: number) => {
    const el = scrollRef.current!;
    const r = el.getBoundingClientRect();
    return (clientX - r.left - HEADER_W + el.scrollLeft - PAD) / pps;
  };
  const yAt = (clientY: number) => clientY - rowsRef.current!.getBoundingClientRect().top;

  const zoomTo = (newPps: number, anchorClientX?: number) => {
    const el = scrollRef.current;
    newPps = clamp(newPps, ZMIN, ZMAX);
    if (!el) return st().setPxPerSec(newPps);
    const r = el.getBoundingClientRect();
    const visX = anchorClientX !== undefined ? anchorClientX - r.left : HEADER_W + PAD + currentTime * pps - el.scrollLeft;
    const t = anchorClientX !== undefined ? timeAt(anchorClientX) : currentTime;
    pendingScroll.current = HEADER_W + PAD + t * newPps - visX;
    st().setPxPerSec(newPps);
  };
  const fitZoom = () => {
    const el = scrollRef.current;
    if (!el) return;
    const d = Math.max(duration, 5);
    const newPps = clamp((el.clientWidth - HEADER_W - PAD * 2 - 40) / d, ZMIN, ZMAX);
    pendingScroll.current = 0;
    st().setPxPerSec(newPps);
  };

  // Ctrl + wheel zoom (non-passive)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const s = useEditor.getState();
        const factor = Math.exp(-e.deltaY * 0.0025);
        const r = el.getBoundingClientRect();
        const t = (e.clientX - r.left - HEADER_W + el.scrollLeft - PAD) / s.pxPerSec;
        const np = clamp(s.pxPerSec * factor, ZMIN, ZMAX);
        pendingScroll.current = HEADER_W + PAD + t * np - (e.clientX - r.left);
        s.setPxPerSec(np);
      } else if (e.shiftKey) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const snapThreshold = 8 / pps;

  // ---- scrub (ruler / empty lanes / playhead)
  const startScrub = (e: React.PointerEvent) => {
    if (e.button !== 0 || st().recording) return;
    e.preventDefault();
    const wasPlaying = engine.playing;
    if (wasPlaying) engine.pause();
    const pts = snapping ? snapPoints(st().project, new Set(), -1) : [];
    const go = (clientX: number) => {
      let t = Math.max(0, timeAt(clientX));
      if (snapping) t = snapTime(t, pts, 6 / pps).value;
      engine.seek(t);
    };
    go(e.clientX);
    const move = (ev: PointerEvent) => go(ev.clientX);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (wasPlaying) void engine.play();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onLaneBgDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.clip')) return;
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey) st().select([]);
    startScrub(e);
  };

  // ---- clip move
  const onClipDown = (e: React.PointerEvent, clip: Clip) => {
    if (e.button !== 0 || st().recording) return;
    e.stopPropagation();
    const s = st();
    const track = s.project.tracks.find((t) => t.id === clip.trackId);
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const wasSelected = s.selection.includes(clip.id);
    if (additive) s.select([clip.id], true);
    else if (!wasSelected) s.select([clip.id]);
    if (track?.locked || additive) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const grabT = timeAt(e.clientX) - clip.start;
    let started = false;
    const proj0 = useEditor.getState().project;
    const selIds = useEditor.getState().selection;
    const moving = proj0.clips.filter(
      (c) => selIds.includes(c.id) && !proj0.tracks.find((t) => t.id === c.trackId)?.locked,
    );
    if (!moving.find((c) => c.id === clip.id)) moving.push(clip);
    const exclude = new Set(moving.map((c) => c.id));
    const pts = snapPoints(proj0, exclude, useEditor.getState().currentTime);
    const minStart = Math.min(...moving.map((c) => c.start));
    const curRows = layoutRows(proj0.tracks, false).rows;

    const move = (ev: PointerEvent) => {
      if (!started) {
        if (Math.abs(ev.clientX - startX) < 4 && Math.abs(ev.clientY - startY) < 4) return;
        started = true;
      }
      let ns = timeAt(ev.clientX) - grabT;
      let snapAt: number | null = null;
      if (useEditor.getState().snapping) {
        const a = snapTime(ns, pts, snapThreshold);
        const b = snapTime(ns + clip.duration, pts, snapThreshold);
        const da = a.snapped !== null ? Math.abs(a.value - ns) : Infinity;
        const db = b.snapped !== null ? Math.abs(b.value - (ns + clip.duration)) : Infinity;
        if (da <= db && a.snapped !== null) {
          ns = a.value;
          snapAt = a.snapped;
        } else if (b.snapped !== null) {
          ns = b.value - clip.duration;
          snapAt = b.snapped;
        }
      }
      let deltaT = ns - clip.start;
      if (minStart + deltaT < 0) deltaT = -minStart;
      const result =
        moving.length === 1
          ? computeTarget(proj0, curRows, yAt(ev.clientY), clip.kind)
          : { target: { type: 'track', trackId: clip.trackId } as DropTarget, lineY: null, rowIndex: curRows.findIndex((r) => r.id === clip.trackId) };
      setDragBoth({ type: 'move', primary: clip, clips: moving, deltaT, result, snapAt });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const d = dragRef.current;
      setDragBoth(null);
      if (!started) {
        if (wasSelected && !additive && selIds.length > 1) useEditor.getState().select([clip.id]);
        return;
      }
      if (!d || d.type !== 'move') return;
      const s2 = useEditor.getState();
      const moves: ClipMove[] = d.clips.map((c) => ({
        clipId: c.id,
        start: c.start + d.deltaT,
        target: c.id === clip.id || d.clips.length === 1 ? d.result.target : { type: 'track', trackId: c.trackId },
      }));
      s2.commit((p) => placeClips(p, moves, s2.magnet));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ---- trim
  const onTrimDown = (e: React.PointerEvent, clip: Clip, edge: 'left' | 'right') => {
    if (e.button !== 0 || st().recording) return;
    e.stopPropagation();
    e.preventDefault();
    const s = st();
    if (!s.selection.includes(clip.id)) s.select([clip.id]);
    const before = s.project;
    const asset = clip.assetId ? s.assets[clip.assetId] : undefined;
    const edgeT = edge === 'left' ? clip.start : clipEnd(clip);
    const grab = timeAt(e.clientX) - edgeT;
    const pts = snapPoints(before, new Set([clip.id]), s.currentTime);
    let started = false;
    const move = (ev: PointerEvent) => {
      let t = timeAt(ev.clientX) - grab;
      let snapAt: number | null = null;
      if (useEditor.getState().snapping) {
        const r = snapTime(t, pts, snapThreshold);
        t = r.value;
        snapAt = r.snapped;
      }
      if (!started) {
        started = true;
        useEditor.getState().checkpoint();
      }
      useEditor.getState().mutate(() => trimClip(before, clip.id, edge, t, asset, useEditor.getState().magnet));
      setDragBoth({ type: 'trim', snapAt });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDragBoth(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ---- external drag & drop (library / OS files)
  const externalInfo = (e: React.DragEvent): { kind: ClipKind; duration: number; name: string; files?: boolean } | null => {
    if (dragPayload.assetId) {
      const a = st().assets[dragPayload.assetId];
      if (!a) return null;
      return { kind: a.kind, duration: a.kind === 'image' ? 5 : a.duration || 5, name: a.name };
    }
    if (dragPayload.textPresetId) return { kind: 'text', duration: 3, name: '文本' };
    if (Array.from(e.dataTransfer.types).includes('Files')) return { kind: 'video', duration: 5, name: '新素材', files: true };
    return null;
  };

  const onDragOver = (e: React.DragEvent) => {
    const info = externalInfo(e);
    if (!info) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    const p = st().project;
    let start = Math.max(0, timeAt(e.clientX));
    let snapAt: number | null = null;
    if (st().snapping) {
      const pts = snapPoints(p, new Set(), st().currentTime);
      const a = snapTime(start, pts, snapThreshold);
      start = a.value;
      snapAt = a.snapped;
    }
    const result = computeTarget(p, layoutRows(p.tracks, false).rows, yAt(e.clientY), info.kind);
    setDragBoth({ type: 'external', ...info, start, result, snapAt });
  };

  const onDragLeave = (e: React.DragEvent) => {
    const el = scrollRef.current;
    if (el && e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
    if (dragRef.current?.type === 'external') setDragBoth(null);
  };

  const onDrop = async (e: React.DragEvent) => {
    const d = dragRef.current;
    setDragBoth(null);
    if (!d || d.type !== 'external') return;
    e.preventDefault();
    e.stopPropagation();
    const s = st();
    if (dragPayload.assetId) {
      s.addAssetToTimeline(dragPayload.assetId, { start: d.start, target: d.result.target });
      dragPayload.assetId = undefined;
    } else if (dragPayload.textPresetId) {
      const preset = TEXT_PRESETS.find((p) => p.id === dragPayload.textPresetId) ?? TEXT_PRESETS[0];
      s.addText(preset, { start: d.start, target: d.result.target });
      dragPayload.textPresetId = undefined;
    } else if (e.dataTransfer.files.length) {
      const imported = await importFiles(e.dataTransfer.files);
      let t = d.start;
      for (const a of imported) {
        if (a.error) continue;
        useEditor.getState().addAssetToTimeline(a.id, { start: t, target: d.result.target });
        t += a.kind === 'image' ? 5 : a.duration;
      }
    }
  };

  // ---- ghost rendering helpers
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const ghostFor = (): { row: RowLayout | null; lineY: number | null; clips: Clip[] } | null => {
    if (!drag || drag.type === 'trim') return null;
    if (drag.type === 'move') {
      const res = drag.result;
      const clips = drag.clips.map((c) => ({ ...c, start: Math.max(0, c.start + drag.deltaT) }));
      const row = res.target.type === 'track' ? rowById.get(res.target.trackId) ?? null : null;
      return { row, lineY: res.lineY, clips };
    }
    const tmp: Clip = {
      ...createTextClip(TEXT_PRESETS[0], drag.start),
      kind: drag.kind,
      name: drag.name,
      duration: drag.duration,
    };
    const row = drag.result.target.type === 'track' ? rowById.get(drag.result.target.trackId) ?? null : null;
    return { row, lineY: drag.result.lineY, clips: [tmp] };
  };
  const ghost = ghostFor();
  const draggingIds = drag?.type === 'move' ? new Set(drag.clips.map((c) => c.id)) : null;

  const hasSel = selection.length > 0;
  const playheadX = HEADER_W + PAD + currentTime * pps;
  const snapAt = drag && 'snapAt' in drag ? drag.snapAt : null;

  return (
    <div className="timeline" style={{ height }}>
      <div className="tl-toolbar">
        <button className="icon-btn" title="撤销 (Ctrl+Z)" disabled={!canUndo} onClick={() => st().undo()}>
          <Undo2 size={16} />
        </button>
        <button className="icon-btn" title="重做 (Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => st().redo()}>
          <Redo2 size={16} />
        </button>
        <span className="sep" />
        <button className="icon-btn" title="分割 (Ctrl+B)" onClick={() => st().splitAtPlayhead()}>
          <Scissors size={16} />
        </button>
        <button className="icon-btn" title="删除 (Delete)" disabled={!hasSel} onClick={() => st().deleteSelected()}>
          <Trash2 size={16} />
        </button>
        <button className="icon-btn" title="复制片段 (Ctrl+D)" disabled={!hasSel} onClick={() => st().duplicateSelected()}>
          <Copy size={16} />
        </button>
        <div className="grow" />
        <button
          ref={recBtnRef}
          className={`rec-btn ${recording ? 'on' : ''}`}
          title="在播放头位置录音配音"
          onClick={() => {
            if (recording) void voiceRecorder.stop();
            else setRecOpen((v) => !v);
          }}
        >
          <Mic size={14} /> {recording ? (recording.phase === 'processing' ? '生成中…' : '停止录音') : '录音'}
        </button>
        <button className={`icon-btn ${magnet ? 'active' : ''}`} title={`主轨磁吸：${magnet ? '开' : '关'}`} onClick={() => st().setMagnet(!magnet)}>
          <Magnet size={16} />
        </button>
        <button className={`icon-btn ${snapping ? 'active' : ''}`} title={`自动吸附：${snapping ? '开' : '关'}`} onClick={() => st().setSnapping(!snapping)}>
          <Crosshair size={16} />
        </button>
        <span className="sep" />
        <button className="icon-btn" title="缩小 (Ctrl+-)" onClick={() => zoomTo(pps / 1.4)}>
          <ZoomOut size={16} />
        </button>
        <input
          className="zoom-slider"
          type="range"
          min={0}
          max={100}
          step={0.5}
          value={ppsToSlider(pps)}
          onChange={(e) => zoomTo(sliderToPps(+e.target.value))}
          title="时间线缩放"
        />
        <button className="icon-btn" title="放大 (Ctrl+=)" onClick={() => zoomTo(pps * 1.4)}>
          <ZoomIn size={16} />
        </button>
        <button className="icon-btn" title="适应窗口" onClick={fitZoom}>
          <Maximize size={15} />
        </button>
      </div>

      {recOpen && !recording && (
        <div ref={popoverRef} className="popover" style={{ right: 220, bottom: 'calc(100% + 4px)' }}>
          <h4>
            录音配音
            <button className="icon-btn sm" onClick={() => setRecOpen(false)}>
              <X size={14} />
            </button>
          </h4>
          <RecordControls compact />
        </div>
      )}

      <div
        className="tl-scroll"
        ref={scrollRef}
        onScroll={onScroll}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <div className="tl-content" style={{ width: contentW, height: rowsHeight + 28 }}>
          <div className="tl-ruler-row" style={{ width: contentW }}>
            <div className="tl-corner">{Math.round(pps)} px/s</div>
            <div className="tl-ruler" onPointerDown={startScrub}>
              <Ruler />
              <div className={`ph-handle ${recording ? 'recording' : ''}`} style={{ left: PAD + currentTime * pps }} />
            </div>
          </div>
          <div className="tl-rows" ref={rowsRef} style={{ height: rowsHeight }} onPointerDown={onLaneBgDown}>
            {rows.map((r) => (
              <TrackRow
                key={r.id}
                row={r}
                project={project}
                pps={pps}
                selSet={selSet}
                assets={assets}
                draggingIds={draggingIds}
                onClipDown={onClipDown}
                onTrimDown={onTrimDown}
              />
            ))}
            {/* recording live clip */}
            {recActive && (
              <RecordingClip
                row={recTrack ? rowById.get(recTrack.id)! : rowById.get('__rec')!}
                start={recording!.start}
                elapsed={recording!.elapsed}
                peaks={recording!.peaks}
                pps={pps}
              />
            )}
            {/* ghosts */}
            {ghost &&
              ghost.clips.map((c) => {
                const own = drag?.type === 'move' && drag.clips.length > 1 ? rowById.get(c.trackId) : ghost.row;
                const top = own ? own.top : (ghost.lineY ?? 0) - 14;
                const h = own ? own.height : 28;
                const track = own?.track ?? project.tracks[0];
                return (
                  <div key={`g-${c.id}`} style={{ position: 'absolute', left: HEADER_W, right: 0, top, height: h, pointerEvents: 'none' }}>
                    <ClipView clip={c} asset={c.assetId ? assets[c.assetId] : undefined} track={track} pps={pps} height={h} selected={false} ghost />
                  </div>
                );
              })}
            {ghost && ghost.lineY !== null && <div className="insert-line" style={{ left: HEADER_W, right: 0, top: ghost.lineY - 1 }} />}
          </div>
          {snapAt !== null && <div className="snap-line" style={{ left: HEADER_W + PAD + snapAt * pps, top: 28 }} />}
          <div className={`playhead ${recording ? 'recording' : ''}`} style={{ left: playheadX }} />
        </div>
      </div>
    </div>
  );
}

interface TrackRowProps {
  row: RowLayout;
  project: Project;
  pps: number;
  selSet: Set<string>;
  assets: ReturnType<typeof useEditor.getState>['assets'];
  draggingIds: Set<string> | null;
  onClipDown: (e: React.PointerEvent, c: Clip) => void;
  onTrimDown: (e: React.PointerEvent, c: Clip, edge: 'left' | 'right') => void;
}

function TrackRow({ row, project, pps, selSet, assets, draggingIds, onClipDown, onTrimDown }: TrackRowProps) {
  const st = useEditor.getState;
  const t = row.track;
  const style: React.CSSProperties = { position: 'absolute', top: row.top, height: row.height, left: 0, right: 0 };
  if (!t) {
    return (
      <div className="tl-row" style={style}>
        <div className="tl-header">
          <span className="tname" style={{ color: '#fca5a5' }}>
            <Mic size={12} /> 录音中…
          </span>
        </div>
        <div className="tl-lane" />
      </div>
    );
  }
  const clips = project.clips.filter((c) => c.trackId === t.id);
  const icon = t.kind === 'video' ? <Film size={12} /> : t.kind === 'text' ? <Type size={12} /> : t.voiceover ? <Mic size={12} /> : <AudioLines size={12} />;
  const label = t.main ? '主轨' : t.name || (t.kind === 'video' ? '画中画' : t.kind === 'text' ? '文本' : t.voiceover ? '配音' : '音频');
  return (
    <div className="tl-row" style={style} data-track-id={t.id}>
      <div className={`tl-header ${t.main ? 'main' : ''}`} onPointerDown={(e) => e.stopPropagation()}>
        <span className="tname" title={label}>
          {icon} {label}
        </span>
        <button className={`icon-btn sm ${t.locked ? 'active' : ''}`} title={t.locked ? '解锁轨道' : '锁定轨道'} onClick={() => st().updateTrack(t.id, { locked: !t.locked })}>
          {t.locked ? <Lock size={12} /> : <Unlock size={12} />}
        </button>
        {t.kind !== 'audio' && (
          <button className={`icon-btn sm ${t.hidden ? 'active' : ''}`} title={t.hidden ? '显示轨道' : '隐藏轨道'} onClick={() => st().updateTrack(t.id, { hidden: !t.hidden })}>
            {t.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
          </button>
        )}
        {t.kind !== 'text' && (
          <button className={`icon-btn sm ${t.muted ? 'active' : ''}`} title={t.muted ? '取消静音' : '静音轨道'} onClick={() => st().updateTrack(t.id, { muted: !t.muted })}>
            {t.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
          </button>
        )}
      </div>
      <div className={`tl-lane ${t.main ? 'main' : ''} ${t.locked ? 'locked' : ''}`} style={{ opacity: t.hidden ? 0.5 : 1 }}>
        {t.main && clips.length === 0 && (
          <div className="tl-main-empty">
            <Film size={14} /> 将素材拖拽到这里，开始你的创作
          </div>
        )}
        {clips.map((c) => (
          <ClipView
            key={c.id}
            clip={c}
            asset={c.assetId ? assets[c.assetId] : undefined}
            track={t}
            pps={pps}
            height={row.height}
            selected={selSet.has(c.id)}
            dimmed={!!draggingIds?.has(c.id)}
            onPointerDown={onClipDown}
            onTrimDown={onTrimDown}
          />
        ))}
      </div>
    </div>
  );
}

function RecordingClip({ row, start, elapsed, peaks, pps }: { row: RowLayout; start: number; elapsed: number; peaks: number[]; pps: number }) {
  if (!row) return null;
  const fake = { kind: 'audio' as const, start, duration: Math.max(0.05, elapsed), inPoint: 0, speed: 1, volume: 1 };
  return (
    <div style={{ position: 'absolute', left: HEADER_W, right: 0, top: row.top, height: row.height, pointerEvents: 'none' }}>
      <div className="clip recording" style={{ left: PAD + start * pps, width: Math.max(2, elapsed * pps) }}>
        <ClipCanvas clip={fake} peaksOverride={peaks} pps={pps} height={row.height - 2} waveColor="#fca5a5" />
        <div className="clip-label">
          <Mic size={11} /> 录音中
        </div>
      </div>
    </div>
  );
}

// keep unused import references for tree-shaking clarity
void createClipFromAsset;
void GAP;
