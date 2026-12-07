import { memo, useEffect, useRef, useState } from 'react';
import { Gauge, Mic, Music, Type, VolumeX } from 'lucide-react';
import type { Clip, MediaAsset, Track } from '../../types';
import { useEditor } from '../../store/editor';
import { HEADER_W, PAD } from './geometry';
import { PEAKS_PER_SEC, formatDuration } from '../../utils';

const imgCache = new Map<string, HTMLImageElement>();
function getImg(src: string, onLoad: () => void): HTMLImageElement | null {
  let img = imgCache.get(src);
  if (!img) {
    img = new Image();
    img.src = src;
    imgCache.set(src, img);
  }
  if (img.complete && img.naturalWidth) return img;
  img.addEventListener('load', onLoad, { once: true });
  return null;
}

interface CanvasProps {
  clip: Pick<Clip, 'kind' | 'start' | 'duration' | 'inPoint' | 'speed' | 'volume'>;
  asset?: Pick<MediaAsset, 'peaks' | 'thumbnails' | 'thumbInterval' | 'width' | 'height' | 'kind' | 'hasAudio'>;
  peaksOverride?: number[];
  pps: number;
  height: number;
  waveColor: string;
}

/** Draws only the visible part of a clip (filmstrip / waveform). */
export const ClipCanvas = memo(function ClipCanvas({ clip, asset, peaksOverride, pps, height, waveColor }: CanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const scrollLeft = useEditor((s) => s.scrollLeft);
  const vw = useEditor((s) => s.viewportWidth);
  const [ver, setVer] = useState(0);

  const clipLeft = PAD + clip.start * pps;
  const clipW = Math.max(1, clip.duration * pps);
  const margin = 200;
  const visStart = Math.max(0, Math.floor(scrollLeft - clipLeft - margin));
  const visEnd = Math.min(clipW, Math.ceil(scrollLeft + vw - HEADER_W - clipLeft + margin));
  const visW = Math.max(0, visEnd - visStart);
  // quantise so we don't redraw on every pixel of scroll
  const qStart = Math.floor(visStart / 100) * 100;
  const qEnd = Math.min(clipW, Math.ceil(visEnd / 100) * 100);
  const qW = Math.max(0, qEnd - qStart);

  useEffect(() => {
    const cv = ref.current;
    if (!cv || qW <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.max(1, Math.round(qW * dpr));
    cv.height = Math.max(1, Math.round(height * dpr));
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, qW, height);

    const thumbs = asset?.thumbnails;
    const isVisual = clip.kind === 'video' || clip.kind === 'image';
    if (isVisual && thumbs && thumbs.length) {
      const aspect = asset?.width && asset?.height ? asset.width / asset.height : 16 / 9;
      const tileW = Math.max(16, height * aspect);
      const firstTile = Math.floor(qStart / tileW);
      for (let i = firstTile; i * tileW < qEnd; i++) {
        const x = i * tileW;
        let idx = 0;
        if (clip.kind === 'video' && asset?.thumbInterval) {
          const src = clip.inPoint + ((x + tileW / 2) / pps) * clip.speed;
          idx = Math.max(0, Math.min(thumbs.length - 1, Math.floor(src / asset.thumbInterval)));
        }
        const img = getImg(thumbs[idx], () => setVer((v) => v + 1));
        if (img) {
          g.drawImage(img, x - qStart, 0, tileW, height);
        }
      }
    }

    const peaks = peaksOverride ?? asset?.peaks;
    if (peaks && peaks.length && (clip.kind === 'audio' || (clip.kind === 'video' && asset?.hasAudio))) {
      const band = clip.kind === 'audio' ? { y0: 14, y1: height - 2 } : { y0: height * 0.62, y1: height - 1 };
      if (clip.kind === 'video') {
        g.fillStyle = 'rgba(0,0,0,0.45)';
        g.fillRect(0, band.y0, qW, band.y1 - band.y0);
      }
      const mid = clip.kind === 'audio' ? (band.y0 + band.y1) / 2 : band.y1;
      const amp = clip.kind === 'audio' ? (band.y1 - band.y0) / 2 : band.y1 - band.y0;
      g.fillStyle = waveColor;
      const vol = Math.min(1.6, clip.volume);
      for (let px = 0; px < qW; px++) {
        const t0 = (qStart + px) / pps;
        const t1 = (qStart + px + 1) / pps;
        const s0 = clip.inPoint + t0 * clip.speed;
        const s1 = clip.inPoint + t1 * clip.speed;
        const i0 = Math.floor(s0 * PEAKS_PER_SEC);
        const i1 = Math.max(i0 + 1, Math.ceil(s1 * PEAKS_PER_SEC));
        let m = 0;
        for (let i = i0; i < i1 && i < peaks.length; i++) if (peaks[i] > m) m = peaks[i];
        if (i0 >= peaks.length) break;
        const v = Math.min(1, Math.sqrt(m) * vol);
        const h = Math.max(0.5, v * amp);
        if (clip.kind === 'audio') g.fillRect(px, mid - h, 1, h * 2);
        else g.fillRect(px, mid - h, 1, h);
      }
    }
  }, [qStart, qEnd, qW, height, pps, clip.kind, clip.inPoint, clip.speed, clip.volume, asset, peaksOverride, waveColor, ver]);

  if (visW <= 0) return null;
  return <canvas ref={ref} style={{ left: qStart, width: qW }} />;
});

interface ClipViewProps {
  clip: Clip;
  asset?: MediaAsset;
  track: Track;
  pps: number;
  height: number;
  selected: boolean;
  dimmed?: boolean;
  ghost?: boolean;
  onPointerDown?: (e: React.PointerEvent, clip: Clip) => void;
  onTrimDown?: (e: React.PointerEvent, clip: Clip, edge: 'left' | 'right') => void;
}

export const ClipView = memo(function ClipView({ clip, asset, track, pps, height, selected, dimmed, ghost, onPointerDown, onTrimDown }: ClipViewProps) {
  const left = PAD + clip.start * pps;
  const width = Math.max(2, clip.duration * pps);
  const isVoice = clip.kind === 'audio' && !!asset?.isRecording;
  const cls = ['clip', isVoice ? 'voice' : clip.kind, selected ? 'selected' : '', dimmed ? 'dragging-src' : '', ghost ? 'ghost' : ''].join(' ');
  const waveColor = isVoice ? '#c4b5fd' : clip.kind === 'video' ? '#7dd3fc' : '#5eead4';
  const muted = track.muted || clip.volume === 0;
  return (
    <div
      className={cls}
      style={{ left, width }}
      onPointerDown={onPointerDown ? (e) => onPointerDown(e, clip) : undefined}
      data-clip-id={clip.id}
      title={`${clip.name}  ${formatDuration(clip.duration)}`}
    >
      {clip.kind !== 'text' && <ClipCanvas clip={clip} asset={asset} pps={pps} height={height - 2} waveColor={waveColor} />}
      {clip.fadeIn > 0 && (
        <div
          className="fade-mark"
          style={{ left: 0, width: clip.fadeIn * pps, background: 'linear-gradient(to top right, rgba(0,0,0,0.45) 50%, transparent 50%)' }}
        />
      )}
      {clip.fadeOut > 0 && (
        <div
          className="fade-mark"
          style={{ right: 0, width: clip.fadeOut * pps, background: 'linear-gradient(to top left, rgba(0,0,0,0.45) 50%, transparent 50%)' }}
        />
      )}
      {width > 24 && (
        <div className="clip-label">
          {clip.kind === 'text' && <Type size={11} />}
          {clip.kind === 'audio' && (isVoice ? <Mic size={11} /> : <Music size={11} />)}
          {muted && clip.kind !== 'text' && clip.kind !== 'image' && <VolumeX size={11} />}
          {clip.speed !== 1 && (
            <span className="badge">
              <Gauge size={9} style={{ verticalAlign: -1 }} /> {clip.speed}x
            </span>
          )}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{clip.kind === 'text' ? clip.text?.content : clip.name}</span>
          {width > 140 && <span style={{ opacity: 0.7 }}>{formatDuration(clip.duration)}</span>}
        </div>
      )}
      {onTrimDown && !track.locked && (
        <>
          <div className="trim l" onPointerDown={(e) => onTrimDown(e, clip, 'left')} />
          <div className="trim r" onPointerDown={(e) => onTrimDown(e, clip, 'right')} />
        </>
      )}
    </div>
  );
});
