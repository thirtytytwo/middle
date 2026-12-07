import { useEditor } from '../store/editor';
import type { Clip, MediaAsset, Project, TextStyle } from '../types';
import { clipEnd, projectDuration } from '../core/timeline';
import { encodeWav } from './audioUtils';

interface ScheduledSource {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

export interface ClipBox {
  /** center in project px */
  cx: number;
  cy: number;
  /** size in project px after scale */
  w: number;
  h: number;
  rotation: number;
}

const store = () => useEditor.getState();

function filterString(c: Clip): string {
  const a = c.adjust;
  if (!a) return 'none';
  const parts: string[] = [];
  if (a.brightness) parts.push(`brightness(${(1 + a.brightness / 100).toFixed(3)})`);
  if (a.contrast) parts.push(`contrast(${(1 + a.contrast / 100).toFixed(3)})`);
  if (a.saturation) parts.push(`saturate(${(1 + a.saturation / 100).toFixed(3)})`);
  if (a.blur) parts.push(`blur(${a.blur}px)`);
  return parts.length ? parts.join(' ') : 'none';
}

export function textFont(s: TextStyle): string {
  return `${s.italic ? 'italic ' : ''}${s.bold ? '700 ' : '400 '}${s.fontSize}px ${s.fontFamily}`;
}

class Engine {
  ctx: AudioContext;
  master: GainNode;
  buffers = new Map<string, AudioBuffer>();
  private canvas: HTMLCanvasElement | null = null;
  private c2d: CanvasRenderingContext2D | null = null;
  private measureCtx: CanvasRenderingContext2D;
  private pool = new Map<string, HTMLVideoElement[]>();
  private assigned = new Map<string, HTMLVideoElement>();
  private images = new Map<string, HTMLImageElement>();
  private sources: ScheduledSource[] = [];
  private t0 = 0;
  private ctxStart = 0;
  private raf = 0;
  private renderQueued = false;
  private host: HTMLDivElement | null = null;
  playing = false;
  /** keep the clock running past the project end (voice-over recording) */
  extendBeyondEnd = false;
  tickListeners = new Set<(t: number) => void>();
  private stopListeners = new Set<() => void>();
  private masterMuted = false;
  private exportAbort: (() => void) | null = null;

  constructor() {
    const AC: typeof AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.measureCtx = document.createElement('canvas').getContext('2d')!;
    useEditor.subscribe((s, prev) => {
      if (s.project !== prev.project || s.assets !== prev.assets) {
        if (this.playing) this.scheduleFrom(this.getTime());
        this.requestRender();
      } else if (!this.playing && s.currentTime !== prev.currentTime) {
        this.requestRender();
      }
    });
  }

  private ensureHost(): HTMLDivElement {
    if (!this.host) {
      this.host = document.createElement('div');
      this.host.style.cssText = 'position:fixed;left:-10px;top:-10px;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;';
      document.body.appendChild(this.host);
    }
    return this.host;
  }

  attachCanvas(canvas: HTMLCanvasElement | null) {
    this.canvas = canvas;
    this.c2d = canvas ? canvas.getContext('2d') : null;
    this.requestRender();
  }

  getCanvas() {
    return this.canvas;
  }

  // ---------------------------------------------------------------- assets
  async decodeAudio(assetId: string, blob: Blob): Promise<AudioBuffer | null> {
    try {
      const ab = await blob.arrayBuffer();
      const buf = await this.ctx.decodeAudioData(ab);
      this.buffers.set(assetId, buf);
      return buf;
    } catch {
      return null;
    }
  }

  forgetAsset(assetId: string) {
    this.buffers.delete(assetId);
    const els = this.pool.get(assetId);
    if (els) {
      for (const el of els) {
        el.pause();
        el.removeAttribute('src');
        el.load();
        el.remove();
      }
      this.pool.delete(assetId);
    }
    for (const [cid, el] of this.assigned) if (els?.includes(el)) this.assigned.delete(cid);
    this.images.delete(assetId);
  }

  private getImage(asset: MediaAsset): HTMLImageElement {
    let img = this.images.get(asset.id);
    if (!img || img.src !== asset.url) {
      img = new Image();
      img.onload = () => this.requestRender();
      img.src = asset.url;
      this.images.set(asset.id, img);
    }
    return img;
  }

  private acquireVideo(asset: MediaAsset, desired: number): HTMLVideoElement {
    let els = this.pool.get(asset.id);
    if (!els) {
      els = [];
      this.pool.set(asset.id, els);
    }
    const inUse = new Set(this.assigned.values());
    const free = els.filter((e) => !inUse.has(e) && e.src === asset.url);
    if (free.length) {
      free.sort((a, b) => Math.abs(a.currentTime - desired) - Math.abs(b.currentTime - desired));
      return free[0];
    }
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.preload = 'auto';
    el.src = asset.url;
    const rr = () => {
      if (!this.playing) this.requestRender();
    };
    el.addEventListener('seeked', rr);
    el.addEventListener('loadeddata', rr);
    this.ensureHost().appendChild(el);
    els.push(el);
    return el;
  }

  // ---------------------------------------------------------------- transport
  get ctxStartTime() {
    return this.ctxStart;
  }

  getTime(): number {
    if (!this.playing) return store().currentTime;
    return this.t0 + Math.max(0, this.ctx.currentTime - this.ctxStart);
  }

  async play() {
    if (this.playing) return;
    const s = store();
    const dur = projectDuration(s.project);
    let t = s.currentTime;
    if (!this.extendBeyondEnd) {
      if (dur <= 0) return;
      if (t >= dur - 0.02) t = 0;
    }
    try {
      await this.ctx.resume();
    } catch {
      /* ignore */
    }
    this.playing = true;
    useEditor.setState({ playing: true, currentTime: t });
    this.scheduleFrom(t);
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.tick);
  }

  pause() {
    if (!this.playing) return;
    const t = this.getTime();
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.stopSources();
    for (const el of this.assigned.values()) el.pause();
    useEditor.setState({ playing: false, currentTime: t });
    this.requestRender();
    for (const l of [...this.stopListeners]) l();
  }

  toggle() {
    if (this.playing) this.pause();
    else void this.play();
  }

  seek(t: number) {
    t = Math.max(0, t);
    if (this.playing) {
      useEditor.setState({ currentTime: t });
      this.scheduleFrom(t);
    } else {
      store().setCurrentTime(t);
    }
  }

  setMasterMuted(m: boolean) {
    this.masterMuted = m;
    this.master.gain.setValueAtTime(m ? 0 : 1, this.ctx.currentTime);
  }

  onStop(fn: () => void) {
    this.stopListeners.add(fn);
    return () => this.stopListeners.delete(fn);
  }

  private tick = () => {
    if (!this.playing) return;
    let t = this.getTime();
    const s = store();
    const dur = projectDuration(s.project);
    if (!this.extendBeyondEnd && t >= dur) {
      t = dur;
      useEditor.setState({ currentTime: t });
      this.syncVideos(t, false);
      this.draw(t);
      for (const l of this.tickListeners) l(t);
      this.pause();
      return;
    }
    useEditor.setState({ currentTime: t });
    this.syncVideos(t, true);
    this.draw(t);
    for (const l of this.tickListeners) l(t);
    this.raf = requestAnimationFrame(this.tick);
  };

  // ---------------------------------------------------------------- audio
  private stopSources() {
    for (const s of this.sources) {
      try {
        s.src.stop();
      } catch {
        /* not started */
      }
      s.src.disconnect();
      s.gain.disconnect();
    }
    this.sources = [];
  }

  private scheduleFrom(t: number) {
    this.stopSources();
    this.t0 = t;
    this.ctxStart = this.ctx.currentTime + 0.05;
    this.sources = scheduleClips(this.ctx, this.master, store().project, this.buffers, t, this.ctxStart);
    if (this.masterMuted) this.master.gain.setValueAtTime(0, this.ctx.currentTime);
  }

  // ---------------------------------------------------------------- video
  private syncVideos(t: number, playing: boolean) {
    const s = store();
    const p = s.project;
    const hidden = new Set(p.tracks.filter((tr) => tr.hidden).map((tr) => tr.id));
    const wanted: { clip: Clip; active: boolean }[] = [];
    for (const c of p.clips) {
      if (c.kind !== 'video' || hidden.has(c.trackId)) continue;
      const active = c.start <= t + 1e-6 && t < clipEnd(c) - 1e-6;
      const preroll = playing && !active && c.start > t && c.start - t < 1.2;
      if (active || preroll) wanted.push({ clip: c, active });
    }
    const wantedIds = new Set(wanted.map((w) => w.clip.id));
    for (const [cid, el] of [...this.assigned]) {
      if (!wantedIds.has(cid)) {
        if (!el.paused) el.pause();
        this.assigned.delete(cid);
      }
    }
    const fps = p.fps || 30;
    for (const { clip, active } of wanted) {
      const asset = s.assets[clip.assetId!];
      if (!asset || !asset.url) continue;
      const desired = clip.inPoint + (Math.max(t, clip.start) - clip.start) * clip.speed;
      let el = this.assigned.get(clip.id);
      if (!el) {
        el = this.acquireVideo(asset, desired);
        this.assigned.set(clip.id, el);
      }
      if (el.readyState < 1) continue;
      if (playing && active) {
        if (el.playbackRate !== clip.speed) el.playbackRate = clip.speed;
        if (Math.abs(el.currentTime - desired) > 0.3) el.currentTime = desired;
        if (el.paused) el.play().catch(() => {});
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - desired) > 0.5 / fps && !el.seeking) el.currentTime = desired;
        else if (el.seeking && Math.abs(el.currentTime - desired) > 0.5 / fps) {
          // queue another seek after the current one finishes
          el.currentTime = desired;
        }
      }
    }
  }

  // ---------------------------------------------------------------- render
  requestRender() {
    if (this.renderQueued || this.playing) return;
    this.renderQueued = true;
    requestAnimationFrame(() => {
      this.renderQueued = false;
      if (this.playing) return;
      const t = store().currentTime;
      this.syncVideos(t, false);
      this.draw(t);
    });
  }

  private draw(t: number) {
    const cv = this.canvas;
    const g = this.c2d;
    if (!cv || !g) return;
    const s = store();
    const p = s.project;
    if (cv.width !== p.width || cv.height !== p.height) {
      cv.width = p.width;
      cv.height = p.height;
    }
    g.save();
    g.fillStyle = p.background || '#000';
    g.fillRect(0, 0, p.width, p.height);
    g.restore();
    const order = [...p.tracks].reverse();
    for (const tr of order) {
      if (tr.kind === 'audio' || tr.hidden) continue;
      for (const c of p.clips) {
        if (c.trackId !== tr.id) continue;
        if (!(c.start <= t + 1e-6 && t < clipEnd(c) - 1e-6)) continue;
        this.drawClip(g, p, c, s.assets[c.assetId ?? '']);
      }
    }
  }

  private drawClip(g: CanvasRenderingContext2D, p: Project, c: Clip, asset?: MediaAsset) {
    const tf = c.transform;
    g.save();
    g.translate(p.width / 2 + tf.x, p.height / 2 + tf.y);
    if (tf.rotation) g.rotate((tf.rotation * Math.PI) / 180);
    g.globalAlpha = Math.max(0, Math.min(1, tf.opacity));
    if (c.kind === 'text' && c.text) {
      g.scale(tf.scale, tf.scale);
      this.drawText(g, c.text);
      g.restore();
      return;
    }
    let src: CanvasImageSource | null = null;
    let mw = 0;
    let mh = 0;
    if (c.kind === 'video') {
      const el = this.assigned.get(c.id);
      if (el && el.readyState >= 2) {
        src = el;
        mw = el.videoWidth;
        mh = el.videoHeight;
      }
    } else if (c.kind === 'image' && asset) {
      const img = this.getImage(asset);
      if (img.complete && img.naturalWidth) {
        src = img;
        mw = img.naturalWidth;
        mh = img.naturalHeight;
      }
    }
    if (src && mw && mh) {
      const fit = Math.min(p.width / mw, p.height / mh) * tf.scale;
      const dw = mw * fit;
      const dh = mh * fit;
      const f = filterString(c);
      if (f !== 'none') g.filter = f;
      g.drawImage(src, -dw / 2, -dh / 2, dw, dh);
    }
    g.restore();
  }

  measureText(s: TextStyle): { w: number; h: number; lines: string[]; lineH: number; widths: number[]; pad: number } {
    const g = this.measureCtx;
    g.font = textFont(s);
    const lines = (s.content || ' ').split('\n');
    const widths = lines.map((l) => g.measureText(l || ' ').width);
    const lineH = s.fontSize * 1.25;
    const pad = s.background ? s.fontSize * 0.3 : s.strokeWidth;
    return { w: Math.max(...widths) + pad * 2, h: lines.length * lineH + pad * 2, lines, lineH, widths, pad };
  }

  private drawText(g: CanvasRenderingContext2D, s: TextStyle) {
    const m = this.measureText(s);
    g.font = textFont(s);
    g.textBaseline = 'middle';
    if (s.background) {
      g.fillStyle = s.background;
      const r = Math.min(m.h / 2, s.fontSize * 0.2);
      roundRect(g, -m.w / 2, -m.h / 2, m.w, m.h, r);
      g.fill();
    }
    const top = -m.h / 2 + m.pad;
    m.lines.forEach((line, i) => {
      const y = top + m.lineH * (i + 0.5);
      let x = 0;
      const inner = m.w - m.pad * 2;
      if (s.align === 'left') x = -inner / 2;
      else if (s.align === 'right') x = inner / 2 - m.widths[i];
      else x = -m.widths[i] / 2;
      if (s.strokeWidth > 0) {
        g.lineJoin = 'round';
        g.lineWidth = s.strokeWidth * 2;
        g.strokeStyle = s.strokeColor;
        g.strokeText(line, x, y);
      }
      g.fillStyle = s.color;
      g.fillText(line, x, y);
    });
  }

  /** bounding box for selection overlay / hit testing */
  clipBox(c: Clip): ClipBox | null {
    const s = store();
    const p = s.project;
    const tf = c.transform;
    let w = 0;
    let h = 0;
    if (c.kind === 'text' && c.text) {
      const m = this.measureText(c.text);
      w = m.w * tf.scale;
      h = m.h * tf.scale;
    } else if (c.kind === 'video' || c.kind === 'image') {
      const a = s.assets[c.assetId ?? ''];
      let mw = a?.width || 0;
      let mh = a?.height || 0;
      const el = this.assigned.get(c.id);
      if ((!mw || !mh) && el) {
        mw = el.videoWidth;
        mh = el.videoHeight;
      }
      if (!mw || !mh) {
        mw = p.width;
        mh = p.height;
      }
      const fit = Math.min(p.width / mw, p.height / mh) * tf.scale;
      w = mw * fit;
      h = mh * fit;
    } else return null;
    return { cx: p.width / 2 + tf.x, cy: p.height / 2 + tf.y, w, h, rotation: tf.rotation };
  }

  // ---------------------------------------------------------------- export
  pickVideoMime(): { mime: string; ext: string } | null {
    const cands: [string, string][] = [
      ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'mp4'],
      ['video/mp4', 'mp4'],
      ['video/webm;codecs=vp9,opus', 'webm'],
      ['video/webm;codecs=vp8,opus', 'webm'],
      ['video/webm', 'webm'],
    ];
    if (typeof MediaRecorder === 'undefined') return null;
    for (const [m, e] of cands) if (MediaRecorder.isTypeSupported(m)) return { mime: m, ext: e };
    return null;
  }

  async exportVideo(onProgress: (p: number) => void, preferWebm = false): Promise<{ blob: Blob; ext: string } | null> {
    const s = store();
    const dur = projectDuration(s.project);
    if (!this.canvas || dur <= 0) throw new Error('时间线为空');
    let fmt = this.pickVideoMime();
    if (preferWebm && MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')) fmt = { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' };
    if (!fmt) throw new Error('当前浏览器不支持 MediaRecorder 导出');
    this.pause();
    this.seek(0);
    // let video elements seek to frame 0
    await new Promise((r) => setTimeout(r, 400));
    this.syncVideos(0, false);
    this.draw(0);
    await new Promise((r) => setTimeout(r, 300));
    const dest = this.ctx.createMediaStreamDestination();
    this.master.connect(dest);
    const vstream = this.canvas.captureStream(s.project.fps || 30);
    const stream = new MediaStream([...vstream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const rec = new MediaRecorder(stream, { mimeType: fmt.mime, videoBitsPerSecond: 10_000_000, audioBitsPerSecond: 192_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    let aborted = false;
    const done = new Promise<void>((resolve) => {
      const off = this.onStop(() => {
        off();
        resolve();
      });
      this.exportAbort = () => {
        aborted = true;
        this.pause();
      };
    });
    const tickL = (t: number) => onProgress(Math.min(1, t / dur));
    this.tickListeners.add(tickL);
    rec.start(250);
    await this.play();
    await done;
    this.tickListeners.delete(tickL);
    this.exportAbort = null;
    // allow the final frames to flush
    await new Promise((r) => setTimeout(r, 300));
    const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
    rec.stop();
    await stopped;
    this.master.disconnect(dest);
    vstream.getTracks().forEach((tr) => tr.stop());
    if (aborted) return null;
    return { blob: new Blob(chunks, { type: fmt.mime.split(';')[0] }), ext: fmt.ext };
  }

  cancelExport() {
    this.exportAbort?.();
  }

  async renderAudioMix(sampleRate = 48000): Promise<AudioBuffer> {
    const p = store().project;
    const dur = projectDuration(p);
    if (dur <= 0) throw new Error('时间线为空');
    const off = new OfflineAudioContext(2, Math.ceil(dur * sampleRate), sampleRate);
    scheduleClips(off, off.destination, p, this.buffers, 0, 0);
    return off.startRendering();
  }

  async exportAudioWav(): Promise<Blob> {
    return encodeWav(await this.renderAudioMix());
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** clip gain at timeline-relative time tau */
export function clipGainAt(c: Clip, tau: number): number {
  let g = c.volume;
  if (c.fadeIn > 0 && tau < c.fadeIn) g *= Math.max(0, tau / c.fadeIn);
  if (c.fadeOut > 0 && tau > c.duration - c.fadeOut) g *= Math.max(0, (c.duration - tau) / c.fadeOut);
  return g;
}

/** Schedule all audible clips on an audio context starting at timeline `fromT` mapped to ctx time `when0`. */
export function scheduleClips(
  ctx: BaseAudioContext,
  dest: AudioNode,
  p: Project,
  buffers: Map<string, AudioBuffer>,
  fromT: number,
  when0: number,
): ScheduledSource[] {
  const out: ScheduledSource[] = [];
  const muted = new Set(p.tracks.filter((t) => t.muted).map((t) => t.id));
  for (const c of p.clips) {
    if (c.kind !== 'audio' && c.kind !== 'video') continue;
    if (muted.has(c.trackId) || c.volume <= 0 || !c.assetId) continue;
    const buf = buffers.get(c.assetId);
    if (!buf) continue;
    const end = clipEnd(c);
    if (end <= fromT) continue;
    const offTl = Math.max(0, fromT - c.start);
    const when = when0 + Math.max(0, c.start - fromT);
    const srcOffset = c.inPoint + offTl * c.speed;
    if (srcOffset >= buf.duration) continue;
    const durBuf = Math.min((c.duration - offTl) * c.speed, buf.duration - srcOffset);
    if (durBuf <= 0) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = c.speed;
    const gain = ctx.createGain();
    // gain envelope
    const pts = new Set<number>([offTl, c.duration]);
    if (c.fadeIn > offTl) pts.add(c.fadeIn);
    if (c.duration - c.fadeOut > offTl) pts.add(c.duration - c.fadeOut);
    const sorted = [...pts].filter((x) => x >= offTl).sort((a, b) => a - b);
    gain.gain.setValueAtTime(clipGainAt(c, offTl), when);
    for (const tau of sorted.slice(1)) gain.gain.linearRampToValueAtTime(clipGainAt(c, tau), when + (tau - offTl));
    src.connect(gain).connect(dest);
    src.start(when, srcOffset, durBuf);
    out.push({ src, gain });
  }
  return out;
}

export const engine = new Engine();
