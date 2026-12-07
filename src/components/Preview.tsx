import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, Pause, Play, SkipBack, SkipForward, Film } from 'lucide-react';
import { useEditor } from '../store/editor';
import { engine } from '../engine/engine';
import { clipEnd, projectDuration } from '../core/timeline';
import { formatTimecode } from '../utils';
import type { Clip } from '../types';

export const RATIOS: { label: string; w: number; h: number }[] = [
  { label: '16:9', w: 1920, h: 1080 },
  { label: '9:16', w: 1080, h: 1920 },
  { label: '1:1', w: 1080, h: 1080 },
  { label: '4:3', w: 1440, h: 1080 },
  { label: '3:4', w: 1080, h: 1440 },
  { label: '21:9', w: 2520, h: 1080 },
];

function activeVisualClips(): Clip[] {
  const s = useEditor.getState();
  const t = s.currentTime;
  const p = s.project;
  const out: Clip[] = [];
  // top-most first
  for (const tr of p.tracks) {
    if (tr.kind === 'audio' || tr.hidden) continue;
    for (const c of p.clips) {
      if (c.trackId === tr.id && c.start <= t + 1e-6 && t < clipEnd(c) - 1e-6) out.push(c);
    }
  }
  return out;
}

function hitTest(c: Clip, px: number, py: number): boolean {
  const b = engine.clipBox(c);
  if (!b) return false;
  const a = (-b.rotation * Math.PI) / 180;
  const dx = px - b.cx;
  const dy = py - b.cy;
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  return Math.abs(lx) <= b.w / 2 && Math.abs(ly) <= b.h / 2;
}

export function Preview() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [fullscreen, setFullscreen] = useState(false);
  const pw = useEditor((s) => s.project.width);
  const ph = useEditor((s) => s.project.height);
  const fps = useEditor((s) => s.project.fps);
  const playing = useEditor((s) => s.playing);
  const currentTime = useEditor((s) => s.currentTime);
  const duration = useEditor((s) => projectDuration(s.project));
  const hasClips = useEditor((s) => s.project.clips.length > 0);
  const recording = useEditor((s) => s.recording);

  useEffect(() => {
    engine.attachCanvas(canvasRef.current);
    return () => engine.attachCanvas(null);
  }, []);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      const pad = 24;
      const aw = Math.max(10, r.width - pad);
      const ah = Math.max(10, r.height - pad);
      const sc = Math.min(aw / pw, ah / ph);
      setSize({ w: Math.floor(pw * sc), h: Math.floor(ph * sc) });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pw, ph]);

  useEffect(() => {
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const ratioLabel = RATIOS.find((r) => r.w === pw && r.h === ph)?.label ?? '自定义';

  return (
    <div className="panel panel-center" ref={panelRef}>
      <div className="panel-title">播放器</div>
      <div className="preview-stage" ref={stageRef}>
        <div className="preview-canvas-wrap" style={{ width: size.w, height: size.h }}>
          <canvas ref={canvasRef} width={pw} height={ph} />
          <SelectionOverlay scale={size.w / pw} />
        </div>
        {!hasClips && (
          <div className="preview-empty">
            <Film size={34} />
            <div>导入素材并拖到时间线开始创作</div>
          </div>
        )}
        {recording?.phase === 'recording' && (
          <div className="rec-badge">
            <span className="rec-dot" /> 录音中 {formatTimecode(recording.elapsed, fps)}
          </div>
        )}
        {recording?.phase === 'countdown' && <div className="countdown">{recording.countdown}</div>}
      </div>
      <div className="player-bar">
        <div className="timecode">
          <span className="cur">{formatTimecode(currentTime, fps)}</span>
          <span className="tot"> / {formatTimecode(duration, fps)}</span>
        </div>
        <div className="player-controls">
          <button className="icon-btn" title="跳到开头 (Home)" onClick={() => engine.seek(0)}>
            <SkipBack size={16} />
          </button>
          <button className="play-btn" title="播放/暂停 (空格)" onClick={() => engine.toggle()} disabled={!!recording}>
            {playing ? <Pause size={20} fill="white" /> : <Play size={20} fill="white" />}
          </button>
          <button className="icon-btn" title="跳到结尾 (End)" onClick={() => engine.seek(duration)}>
            <SkipForward size={16} />
          </button>
        </div>
        <div className="player-right">
          <select
            className="sel"
            title="画布比例"
            value={ratioLabel}
            onChange={(e) => {
              const r = RATIOS.find((x) => x.label === e.target.value);
              if (r) useEditor.getState().updateProjectSettings({ width: r.w, height: r.h });
            }}
          >
            {RATIOS.map((r) => (
              <option key={r.label} value={r.label}>
                比例 {r.label}
              </option>
            ))}
            {ratioLabel === '自定义' && <option value="自定义">自定义</option>}
          </select>
          <button
            className="icon-btn"
            title="全屏预览"
            onClick={() => {
              if (document.fullscreenElement) void document.exitFullscreen();
              else void panelRef.current?.requestFullscreen();
            }}
          >
            {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Interactive transform box for the selected visual clip */
function SelectionOverlay({ scale }: { scale: number }) {
  const selection = useEditor((s) => s.selection);
  const project = useEditor((s) => s.project);
  const currentTime = useEditor((s) => s.currentTime);
  const playing = useEditor((s) => s.playing);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [, force] = useState(0);

  // re-render when media metadata arrives
  const assets = useEditor((s) => s.assets);
  void assets;
  useEffect(() => {
    const id = setTimeout(() => force((x) => x + 1), 200);
    return () => clearTimeout(id);
  }, [project]);

  const sel = selection.length === 1 ? project.clips.find((c) => c.id === selection[0]) : undefined;
  const visible =
    sel &&
    sel.kind !== 'audio' &&
    sel.start <= currentTime + 1e-6 &&
    currentTime < clipEnd(sel) - 1e-6 &&
    !project.tracks.find((t) => t.id === sel.trackId)?.hidden;
  const box = visible ? engine.clipBox(sel!) : null;

  const toProject = (e: { clientX: number; clientY: number }) => {
    const r = overlayRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };

  const startDrag = (e: React.PointerEvent, clip: Clip, mode: 'move' | 'scale' | 'rotate') => {
    e.stopPropagation();
    e.preventDefault();
    const st = useEditor.getState();
    const locked = st.project.tracks.find((t) => t.id === clip.trackId)?.locked;
    if (locked) return;
    const start = toProject(e);
    const tf0 = { ...clip.transform };
    const b = engine.clipBox(clip)!;
    const d0 = Math.hypot(start.x - b.cx, start.y - b.cy) || 1;
    const a0 = Math.atan2(start.y - b.cy, start.x - b.cx);
    let moved = false;
    const pw = st.project.width;
    const ph = st.project.height;
    const move = (ev: PointerEvent) => {
      const p = toProject(ev);
      if (!moved) {
        if (Math.hypot(p.x - start.x, p.y - start.y) * scale < 2) return;
        moved = true;
        useEditor.getState().checkpoint();
      }
      let tf = { ...tf0 };
      if (mode === 'move') {
        let x = tf0.x + (p.x - start.x);
        let y = tf0.y + (p.y - start.y);
        const th = 12 / scale;
        if (Math.abs(x) < th) x = 0;
        if (Math.abs(y) < th) y = 0;
        tf = { ...tf, x: Math.round(x), y: Math.round(y) };
        void pw;
        void ph;
      } else if (mode === 'scale') {
        const d = Math.hypot(p.x - b.cx, p.y - b.cy);
        tf.scale = Math.max(0.05, Math.min(10, +(tf0.scale * (d / d0)).toFixed(3)));
      } else {
        const a = Math.atan2(p.y - b.cy, p.x - b.cx);
        let deg = tf0.rotation + ((a - a0) * 180) / Math.PI;
        deg = ((deg + 540) % 360) - 180;
        for (const snap of [-180, -90, 0, 90, 180]) if (Math.abs(deg - snap) < 4) deg = snap;
        tf.rotation = Math.round(deg * 10) / 10;
      }
      useEditor.getState().mutate((pr) => ({ ...pr, clips: pr.clips.map((c) => (c.id === clip.id ? { ...c, transform: tf } : c)) }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onBgDown = (e: React.PointerEvent) => {
    if (playing) return;
    const p = toProject(e);
    const hit = activeVisualClips().find((c) => hitTest(c, p.x, p.y));
    if (hit) {
      useEditor.getState().select([hit.id]);
      startDrag(e, hit, 'move');
    } else {
      useEditor.getState().select([]);
    }
  };

  return (
    <div className="preview-overlay" ref={overlayRef} onPointerDown={onBgDown}>
      {box && sel && !playing && (
        <div
          className="sel-box"
          style={{
            left: (box.cx - box.w / 2) * scale,
            top: (box.cy - box.h / 2) * scale,
            width: box.w * scale,
            height: box.h * scale,
            transform: `rotate(${box.rotation}deg)`,
          }}
          onPointerDown={(e) => startDrag(e, sel, 'move')}
        >
          {[
            [0, 0, 'nwse-resize'],
            [100, 0, 'nesw-resize'],
            [0, 100, 'nesw-resize'],
            [100, 100, 'nwse-resize'],
          ].map(([x, y, cur]) => (
            <div
              key={`${x}-${y}`}
              className="sel-handle"
              style={{ left: `${x}%`, top: `${y}%`, cursor: cur as string }}
              onPointerDown={(e) => startDrag(e, sel, 'scale')}
            />
          ))}
          <div className="sel-handle rot" style={{ left: '50%', top: 'calc(100% + 22px)' }} title="旋转" onPointerDown={(e) => startDrag(e, sel, 'rotate')} />
        </div>
      )}
    </div>
  );
}
