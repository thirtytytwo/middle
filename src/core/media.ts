import type { MediaAsset, MediaKind } from '../types';
import { useEditor } from '../store/editor';
import { engine } from '../engine/engine';
import { computePeaks } from '../engine/audioUtils';
import { PEAKS_PER_SEC, uid } from '../utils';
import { saveBlob } from './persist';

/** runtime blob registry (also persisted in IndexedDB) */
export const blobs = new Map<string, Blob>();

const VIDEO_EXT = /\.(mp4|webm|mov|m4v|mkv|ogv|avi)$/i;
const AUDIO_EXT = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;

export function detectKind(file: { type: string; name: string }): MediaKind | null {
  const t = file.type || '';
  if (t.startsWith('video/') || VIDEO_EXT.test(file.name)) return 'video';
  if (t.startsWith('audio/') || AUDIO_EXT.test(file.name)) return 'audio';
  if (t.startsWith('image/') || IMAGE_EXT.test(file.name)) return 'image';
  return null;
}

function loadVideoMeta(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.playsInline = true;
    v.onloadeddata = () => resolve(v);
    v.onerror = () => reject(new Error('无法解码该视频'));
    v.src = url;
  });
}

function seekVideo(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      v.removeEventListener('seeked', done);
      resolve();
    };
    v.addEventListener('seeked', done);
    v.currentTime = t;
    setTimeout(done, 1500);
  });
}

function grab(v: CanvasImageSource, w: number, h: number, maxH: number): string {
  const scale = maxH / h;
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const g = c.getContext('2d')!;
  g.drawImage(v, 0, 0, cw, ch);
  return c.toDataURL('image/jpeg', 0.7);
}

async function processVideo(asset: MediaAsset, blob: Blob) {
  const { updateAsset } = useEditor.getState();
  try {
    const v = await loadVideoMeta(asset.url);
    let duration = v.duration;
    if (!isFinite(duration)) {
      // MediaRecorder webm files may report Infinity; force duration computation
      v.currentTime = 1e7;
      await new Promise((r) => setTimeout(r, 300));
      duration = isFinite(v.duration) ? v.duration : 0;
    }
    const w = v.videoWidth;
    const h = v.videoHeight;
    await seekVideo(v, Math.min(0.1, duration / 2));
    const cover = grab(v, w, h, 120);
    updateAsset(asset.id, { duration, width: w, height: h, cover });
    // audio first (fast) then thumbnails
    const buf = await engine.decodeAudio(asset.id, blob);
    if (buf) updateAsset(asset.id, { hasAudio: true, peaks: computePeaks(buf, PEAKS_PER_SEC) });
    const count = Math.min(80, Math.max(2, Math.ceil(duration / 1)));
    const interval = duration / count;
    const thumbs: string[] = [];
    for (let i = 0; i < count; i++) {
      await seekVideo(v, Math.min(duration - 0.05, i * interval + interval / 2));
      thumbs.push(grab(v, w, h, 64));
      if (i % 10 === 9) updateAsset(asset.id, { thumbnails: [...thumbs], thumbInterval: interval });
    }
    v.removeAttribute('src');
    v.load();
    updateAsset(asset.id, { thumbnails: thumbs, thumbInterval: interval, processing: false });
  } catch (e: any) {
    updateAsset(asset.id, { processing: false, error: e?.message || '加载失败' });
  }
}

async function processAudio(asset: MediaAsset, blob: Blob) {
  const { updateAsset } = useEditor.getState();
  const buf = await engine.decodeAudio(asset.id, blob);
  if (!buf) {
    updateAsset(asset.id, { processing: false, error: '无法解码该音频' });
    return;
  }
  updateAsset(asset.id, { duration: buf.duration, hasAudio: true, peaks: computePeaks(buf, PEAKS_PER_SEC), processing: false });
}

async function processImage(asset: MediaAsset) {
  const { updateAsset } = useEditor.getState();
  await new Promise<void>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || 1920;
      const h = img.naturalHeight || 1080;
      const cover = grab(img, w, h, 120);
      updateAsset(asset.id, { width: w, height: h, cover, thumbnails: [grab(img, w, h, 64)], thumbInterval: 0, processing: false });
      resolve();
    };
    img.onerror = () => {
      updateAsset(asset.id, { processing: false, error: '无法加载图片' });
      resolve();
    };
    img.src = asset.url;
  });
}

export async function processAsset(asset: MediaAsset, blob: Blob) {
  if (asset.kind === 'video') return processVideo(asset, blob);
  if (asset.kind === 'audio') return processAudio(asset, blob);
  return processImage(asset);
}

export async function importFiles(files: File[] | FileList): Promise<MediaAsset[]> {
  const st = useEditor.getState();
  const out: MediaAsset[] = [];
  const list = Array.from(files);
  let rejected = 0;
  for (const f of list) {
    const kind = detectKind(f);
    if (!kind) {
      rejected++;
      continue;
    }
    const asset: MediaAsset = {
      id: uid('asset'),
      name: f.name,
      kind,
      mime: f.type,
      duration: 0,
      url: URL.createObjectURL(f),
      hasAudio: kind === 'audio',
      createdAt: Date.now() + out.length,
      processing: true,
    };
    blobs.set(asset.id, f);
    st.addAsset(asset);
    out.push(asset);
    void saveBlob(asset.id, f);
  }
  if (rejected) st.toast(`${rejected} 个文件格式不支持`, 'error');
  await Promise.all(out.map((a) => processAsset(a, blobs.get(a.id)!)));
  return out.map((a) => useEditor.getState().assets[a.id]).filter(Boolean);
}

/** Register a recorded voice-over blob as an audio asset. */
export async function addRecordedAsset(blob: Blob, name: string, buf: AudioBuffer | null): Promise<MediaAsset> {
  const st = useEditor.getState();
  const asset: MediaAsset = {
    id: uid('asset'),
    name,
    kind: 'audio',
    mime: blob.type,
    duration: buf?.duration ?? 0,
    url: URL.createObjectURL(blob),
    hasAudio: true,
    isRecording: true,
    createdAt: Date.now(),
    peaks: buf ? computePeaks(buf, PEAKS_PER_SEC) : undefined,
  };
  blobs.set(asset.id, blob);
  if (buf) engine.buffers.set(asset.id, buf);
  st.addAsset(asset);
  void saveBlob(asset.id, blob);
  return asset;
}
