import { useEffect, useRef } from 'react';
import { useEditor } from '../../store/editor';
import { formatRulerLabel } from '../../utils';
import { HEADER_W, PAD, RULER_H, rulerStep } from './geometry';

export function Ruler() {
  const ref = useRef<HTMLCanvasElement>(null);
  const pps = useEditor((s) => s.pxPerSec);
  const scrollLeft = useEditor((s) => s.scrollLeft);
  const vw = useEditor((s) => s.viewportWidth);
  const fps = useEditor((s) => s.project.fps);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const w = Math.max(1, vw - HEADER_W);
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(RULER_H * dpr);
    cv.style.width = `${w}px`;
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, RULER_H);
    const { major, minor } = rulerStep(pps);
    const t0 = Math.max(0, (scrollLeft - PAD) / pps);
    const t1 = (scrollLeft + w - PAD) / pps;
    g.font = '10px -apple-system, "Microsoft YaHei", sans-serif';
    g.textBaseline = 'top';
    const firstI = Math.floor(t0 / minor);
    const lastI = Math.ceil(t1 / minor) + 1;
    for (let i = firstI; i <= lastI; i++) {
      const t = i * minor;
      if (t < -1e-9) continue;
      const x = Math.round(PAD + t * pps - scrollLeft) + 0.5;
      const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
      g.strokeStyle = isMajor ? '#6b6b75' : '#3a3a42';
      g.beginPath();
      g.moveTo(x, RULER_H);
      g.lineTo(x, RULER_H - (isMajor ? 10 : 5));
      g.stroke();
      if (isMajor) {
        g.fillStyle = '#8b8b93';
        g.fillText(formatRulerLabel(Math.round(t * fps) / fps, major, fps), x + 3, 5);
      }
    }
  }, [pps, scrollLeft, vw, fps]);

  return <canvas ref={ref} />;
}
