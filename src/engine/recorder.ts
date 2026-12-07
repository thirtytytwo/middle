import { useEditor } from '../store/editor';
import { engine } from './engine';
import { addRecordedAsset } from '../core/media';
import { createClipFromAsset } from '../core/clips';
import { addClips, createTrack, findFreeTrack, insertTrack, type DropTarget } from '../core/timeline';
import { PEAKS_PER_SEC } from '../utils';

export interface RecordOptions {
  countdown: boolean;
  muteOriginal: boolean;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  deviceId?: string;
}

const st = () => useEditor.getState();

class VoiceRecorder {
  private stream: MediaStream | null = null;
  private streamKey = '';
  private analyser: AnalyserNode | null = null;
  private srcNode: MediaStreamAudioSourceNode | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private startTimeline = 0;
  private tickL: ((t: number) => void) | null = null;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private cancelled = false;
  private buf = new Float32Array(2048);
  private recCount = 0;
  private opts: RecordOptions | null = null;
  private lead = 0;

  get isActive() {
    return !!st().recording;
  }

  async openMic(opts: Pick<RecordOptions, 'deviceId' | 'echoCancellation' | 'noiseSuppression'>): Promise<MediaStream> {
    const key = `${opts.deviceId ?? ''}|${opts.echoCancellation}|${opts.noiseSuppression}`;
    if (this.stream && this.streamKey === key && this.stream.getAudioTracks().some((t) => t.readyState === 'live')) return this.stream;
    this.closeMic();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前环境不支持录音（需要 HTTPS 或 localhost）');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: opts.deviceId ? { exact: opts.deviceId } : undefined,
        echoCancellation: opts.echoCancellation,
        noiseSuppression: opts.noiseSuppression,
        autoGainControl: true,
      },
    });
    this.stream = stream;
    this.streamKey = key;
    const ctx = engine.ctx;
    this.srcNode = ctx.createMediaStreamSource(stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.srcNode.connect(this.analyser);
    return stream;
  }

  private users = 0;
  retain() {
    this.users++;
  }
  release() {
    this.users = Math.max(0, this.users - 1);
    if (!this.users) this.closeMic();
  }

  closeMic() {
    if (this.recorder || this.isActive || this.users > 0) return; // keep while recording / in use
    this.srcNode?.disconnect();
    this.srcNode = null;
    this.analyser = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.streamKey = '';
  }

  /** current input peak level 0..1 */
  level(): number {
    if (!this.analyser) return 0;
    if (engine.ctx.state !== 'running') void engine.ctx.resume();
    this.analyser.getFloatTimeDomainData(this.buf);
    let m = 0;
    for (let i = 0; i < this.buf.length; i++) {
      const v = Math.abs(this.buf[i]);
      if (v > m) m = v;
    }
    return Math.min(1, m);
  }

  async start(opts: RecordOptions) {
    if (st().recording) return;
    this.opts = opts;
    this.cancelled = false;
    let stream: MediaStream;
    try {
      stream = await this.openMic(opts);
    } catch (e: any) {
      st().toast(e?.name === 'NotAllowedError' ? '麦克风权限被拒绝，请在浏览器中允许访问麦克风' : `无法访问麦克风：${e?.message ?? e}`, 'error');
      return;
    }
    engine.pause();
    await engine.ctx.resume().catch(() => {});
    if (opts.countdown) {
      useEditor.setState({ recording: { phase: 'countdown', countdown: 3, start: st().currentTime, elapsed: 0, peaks: [] } });
      const ok = await new Promise<boolean>((resolve) => {
        let n = 3;
        this.countdownTimer = setInterval(() => {
          if (this.cancelled || !st().recording) {
            clearInterval(this.countdownTimer!);
            resolve(false);
            return;
          }
          n--;
          if (n <= 0) {
            clearInterval(this.countdownTimer!);
            resolve(true);
          } else {
            const r = st().recording!;
            useEditor.setState({ recording: { ...r, countdown: n } });
          }
        }, 1000);
      });
      if (!ok) {
        useEditor.setState({ recording: null });
        return;
      }
    }

    // re-check stream in case tracks were ended externally
    if (stream.getAudioTracks().every((t) => t.readyState !== 'live')) {
      try {
        stream = await this.openMic(opts);
      } catch {
        useEditor.setState({ recording: null });
        return;
      }
    }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 128000 } : undefined);
    this.recorder = rec;
    this.chunks = [];
    rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);

    engine.extendBeyondEnd = true;
    if (opts.muteOriginal) engine.setMasterMuted(true);
    const playheadStart = st().currentTime;
    useEditor.setState({ recording: { phase: 'recording', countdown: 0, start: playheadStart, elapsed: 0, peaks: [] }, selection: [] });

    let recCtxStart = engine.ctx.currentTime;
    await new Promise<void>((resolve) => {
      rec.onstart = () => {
        recCtxStart = engine.ctx.currentTime;
        resolve();
      };
      rec.start(100);
      setTimeout(resolve, 500);
    });
    await engine.play();
    this.startTimeline = engine.getTime();
    // the recorder started a little before playback actually began; also compensate output latency
    const outLat = (engine.ctx as any).outputLatency || engine.ctx.baseLatency || 0;
    this.lead = Math.max(0, Math.min(0.5, engine.ctxStartTime - recCtxStart + outLat));
    let peaks: number[] = [];
    this.tickL = (t: number) => {
      const r = st().recording;
      if (!r || r.phase !== 'recording') return;
      const elapsed = Math.max(0, t - this.startTimeline);
      const target = Math.floor(elapsed * PEAKS_PER_SEC);
      if (target > peaks.length) {
        const lv = this.level();
        peaks = peaks.concat(new Array(target - peaks.length).fill(lv));
      }
      useEditor.setState({ recording: { ...r, start: this.startTimeline, elapsed, peaks } });
    };
    engine.tickListeners.add(this.tickL);
  }

  async stop(): Promise<void> {
    const r = st().recording;
    if (!r) return;
    if (r.phase === 'countdown') {
      this.cancel();
      return;
    }
    if (r.phase !== 'recording' || !this.recorder) return;
    const rec = this.recorder;
    const startT = this.startTimeline;
    const stopped = new Promise<void>((resolve) => {
      rec.onstop = () => resolve();
      setTimeout(resolve, 3000);
    });
    if (rec.state !== 'inactive') rec.stop();
    this.cleanupPlayback();
    useEditor.setState({ recording: { ...r, phase: 'processing' } });
    await stopped;
    this.recorder = null;
    if (this.cancelled) {
      useEditor.setState({ recording: null });
      this.closeMic();
      return;
    }
    const blob = new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' });
    this.chunks = [];
    let buf: AudioBuffer | null = null;
    try {
      buf = await engine.ctx.decodeAudioData(await blob.arrayBuffer());
    } catch {
      buf = null;
    }
    if (!buf || buf.duration < 0.15) {
      useEditor.setState({ recording: null });
      this.closeMic();
      st().toast('录音时间太短，已丢弃', 'info');
      return;
    }
    this.recCount = Math.max(this.recCount, Object.values(st().assets).filter((a) => a.isRecording).length);
    this.recCount++;
    const asset = await addRecordedAsset(blob, `录音${this.recCount}`, buf);
    placeRecording(asset.id, startT, this.lead < buf.duration - 0.2 ? this.lead : 0);
    useEditor.setState({ recording: null });
    this.closeMic();
    st().toast(`配音已生成到音频轨道（${buf.duration.toFixed(1)} 秒）`, 'success');
  }

  cancel() {
    this.cancelled = true;
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.stop();
    }
    this.recorder = null;
    this.cleanupPlayback();
    useEditor.setState({ recording: null });
    this.closeMic();
  }

  private cleanupPlayback() {
    if (this.tickL) engine.tickListeners.delete(this.tickL);
    this.tickL = null;
    engine.pause();
    engine.extendBeyondEnd = false;
    if (this.opts?.muteOriginal) engine.setMasterMuted(false);
  }
}

/** Put a recorded asset on a free voice-over audio track at `start` (creating one if needed). */
export function placeRecording(assetId: string, start: number, inPoint = 0) {
  const s = st();
  const asset = s.assets[assetId];
  if (!asset) return;
  const clip = createClipFromAsset(asset, start);
  clip.name = asset.name;
  clip.inPoint = inPoint;
  clip.duration = Math.max(0.1, clip.duration - inPoint);
  let target: DropTarget;
  let proj = s.project;
  const free = findFreeTrack(proj, 'audio', start, start + clip.duration, true);
  if (free) target = { type: 'track', trackId: free.id };
  else {
    const t = createTrack('audio', { voiceover: true, name: '配音' });
    target = { type: 'track', trackId: t.id };
    proj = insertTrack(proj, t);
  }
  s.commit(() => addClips(proj, [clip], [target], s.magnet), { selection: [clip.id] });
}

export const voiceRecorder = new VoiceRecorder();
