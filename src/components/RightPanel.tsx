import { useEffect, useState } from 'react';
import { AlignCenter, AlignLeft, AlignRight, Bold, Italic, RotateCcw } from 'lucide-react';
import { useEditor } from '../store/editor';
import { setClipSpeed } from '../core/timeline';
import { defaultAdjust, defaultTransform, hasAudioTrack } from '../core/clips';
import type { Clip, MediaAsset, TextStyle } from '../types';
import { formatTimecode } from '../utils';
import { RATIOS } from './Preview';

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  display?: (v: number) => number;
  parse?: (v: number) => number;
  onChange: (v: number) => void;
}

export function Slider({ label, value, min, max, step = 1, unit, display = (v) => v, parse = (v) => v, onChange }: SliderProps) {
  const shown = display(value);
  const [text, setText] = useState(String(+shown.toFixed(2)));
  useEffect(() => setText(String(+shown.toFixed(2))), [shown]);
  return (
    <div className="prop-row">
      <label>{label}</label>
      <input type="range" min={min} max={max} step={step} value={shown} onChange={(e) => onChange(parse(+e.target.value))} />
      <div style={{ position: 'relative' }}>
        <input
          className="num"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            const v = parseFloat(text);
            if (isFinite(v)) onChange(parse(Math.min(max, Math.max(min, v))));
            else setText(String(+shown.toFixed(2)));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          style={{ paddingRight: unit ? 18 : 6 }}
        />
        {unit && <span style={{ position: 'absolute', right: 5, top: 5, fontSize: 11, color: 'var(--muted)' }}>{unit}</span>}
      </div>
    </div>
  );
}

type Tab = 'video' | 'adjust' | 'audio' | 'speed' | 'text';

export function RightPanel() {
  const selection = useEditor((s) => s.selection);
  const clip = useEditor((s) => (s.selection.length === 1 ? s.project.clips.find((c) => c.id === s.selection[0]) : undefined));
  const asset = useEditor((s) => (clip?.assetId ? s.assets[clip.assetId] : undefined));
  const [tab, setTab] = useState<Tab>('video');

  useEffect(() => {
    if (!clip) return;
    if (clip.kind === 'text') setTab('text');
    else if (clip.kind === 'audio') setTab('audio');
    else setTab('video');
  }, [clip?.kind]);

  const tabs: { id: Tab; label: string }[] = [];
  if (clip) {
    if (clip.kind === 'text') tabs.push({ id: 'text', label: '文本' }, { id: 'video', label: '画面' });
    if (clip.kind === 'video' || clip.kind === 'image') tabs.push({ id: 'video', label: '画面' }, { id: 'adjust', label: '调节' });
    if (hasAudioTrack(clip, asset)) tabs.push({ id: 'audio', label: '音频' });
    if (clip.kind === 'video' || clip.kind === 'audio') tabs.push({ id: 'speed', label: '变速' });
  }
  const active = tabs.find((t) => t.id === tab) ? tab : tabs[0]?.id;

  return (
    <div className="panel panel-right">
      {clip ? (
        <>
          <div className="right-tabs">
            {tabs.map((t) => (
              <button key={t.id} className={`right-tab ${active === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="right-body">
            {active === 'video' && <TransformProps clip={clip} />}
            {active === 'adjust' && <AdjustProps clip={clip} />}
            {active === 'audio' && <AudioProps clip={clip} />}
            {active === 'speed' && <SpeedProps clip={clip} asset={asset} />}
            {active === 'text' && <TextProps clip={clip} />}
            <ClipInfo clip={clip} asset={asset} />
          </div>
        </>
      ) : selection.length > 1 ? (
        <>
          <div className="panel-title">多选</div>
          <div className="right-body">
            <div className="info-box">
              已选中 <b>{selection.length}</b> 个片段。可拖动整体移动，或按 <kbd>Delete</kbd> 删除。
            </div>
            <button className="btn danger" onClick={() => useEditor.getState().deleteSelected()}>
              删除所选片段
            </button>
          </div>
        </>
      ) : (
        <ProjectProps />
      )}
    </div>
  );
}

function useClipUpdater(clip: Clip) {
  const update = useEditor((s) => s.updateClip);
  return (patch: Partial<Clip>, key?: string) => update(clip.id, patch, { key });
}

function TransformProps({ clip }: { clip: Clip }) {
  const up = useClipUpdater(clip);
  const tf = clip.transform;
  const set = (p: Partial<typeof tf>, key: string) => up({ transform: { ...tf, ...p } }, key);
  return (
    <div className="prop-group">
      <div className="prop-group-title">
        位置大小
        <button className="btn small ghost" onClick={() => up({ transform: { ...defaultTransform(), y: clip.kind === 'text' ? tf.y : 0 } })} title="重置">
          <RotateCcw size={12} /> 重置
        </button>
      </div>
      <Slider label="缩放" value={tf.scale} min={1} max={400} display={(v) => Math.round(v * 100)} parse={(v) => v / 100} unit="%" onChange={(v) => set({ scale: v }, 'scale')} />
      <Slider label="位置 X" value={tf.x} min={-4000} max={4000} onChange={(v) => set({ x: v }, 'x')} />
      <Slider label="位置 Y" value={tf.y} min={-4000} max={4000} onChange={(v) => set({ y: v }, 'y')} />
      <Slider label="旋转" value={tf.rotation} min={-180} max={180} unit="°" onChange={(v) => set({ rotation: v }, 'rot')} />
      <Slider label="不透明度" value={tf.opacity} min={0} max={100} display={(v) => Math.round(v * 100)} parse={(v) => v / 100} unit="%" onChange={(v) => set({ opacity: v }, 'op')} />
    </div>
  );
}

function AdjustProps({ clip }: { clip: Clip }) {
  const up = useClipUpdater(clip);
  const a = clip.adjust ?? defaultAdjust();
  const set = (p: Partial<typeof a>, key: string) => up({ adjust: { ...a, ...p } }, key);
  return (
    <div className="prop-group">
      <div className="prop-group-title">
        基础调节
        <button className="btn small ghost" onClick={() => up({ adjust: defaultAdjust() })}>
          <RotateCcw size={12} /> 重置
        </button>
      </div>
      <Slider label="亮度" value={a.brightness} min={-100} max={100} onChange={(v) => set({ brightness: v }, 'br')} />
      <Slider label="对比度" value={a.contrast} min={-100} max={100} onChange={(v) => set({ contrast: v }, 'ct')} />
      <Slider label="饱和度" value={a.saturation} min={-100} max={100} onChange={(v) => set({ saturation: v }, 'sat')} />
      <Slider label="模糊" value={a.blur} min={0} max={30} onChange={(v) => set({ blur: v }, 'blur')} unit="px" />
    </div>
  );
}

function AudioProps({ clip }: { clip: Clip }) {
  const up = useClipUpdater(clip);
  const maxFade = Math.min(10, clip.duration / 2);
  return (
    <div className="prop-group">
      <div className="prop-group-title">音量与淡入淡出</div>
      <Slider
        label="音量"
        value={clip.volume}
        min={0}
        max={200}
        display={(v) => Math.round(v * 100)}
        parse={(v) => v / 100}
        unit="%"
        onChange={(v) => up({ volume: v }, 'vol')}
      />
      <Slider label="淡入" value={clip.fadeIn} min={0} max={+maxFade.toFixed(1)} step={0.1} unit="s" onChange={(v) => up({ fadeIn: v }, 'fi')} />
      <Slider label="淡出" value={clip.fadeOut} min={0} max={+maxFade.toFixed(1)} step={0.1} unit="s" onChange={(v) => up({ fadeOut: v }, 'fo')} />
    </div>
  );
}

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

function SpeedProps({ clip, asset }: { clip: Clip; asset?: MediaAsset }) {
  const setSpeed = (v: number, key?: string) => {
    const s = useEditor.getState();
    s.commit((p) => setClipSpeed(p, clip.id, v, asset, s.magnet), { key: key ? `speed:${clip.id}` : undefined });
  };
  return (
    <div className="prop-group">
      <div className="prop-group-title">常规变速</div>
      <Slider label="倍数" value={clip.speed} min={0.1} max={10} step={0.05} unit="x" onChange={(v) => setSpeed(Math.max(0.1, +v.toFixed(2)), 'k')} />
      <div className="chips">
        {SPEEDS.map((v) => (
          <button key={v} className={`chip ${clip.speed === v ? 'on' : ''}`} onClick={() => setSpeed(v)}>
            {v}x
          </button>
        ))}
      </div>
      <div className="info-box">变速后片段时长：{clip.duration.toFixed(2)} 秒（源素材 {(clip.duration * clip.speed).toFixed(2)} 秒）</div>
    </div>
  );
}

function TextProps({ clip }: { clip: Clip }) {
  const up = useClipUpdater(clip);
  const s = clip.text!;
  const set = (p: Partial<TextStyle>, key?: string) => up({ text: { ...s, ...p }, ...(p.content !== undefined ? { name: p.content } : {}) }, key);
  return (
    <div className="prop-group">
      <div className="prop-group-title">文本内容</div>
      <textarea className="txt" rows={3} value={s.content} onChange={(e) => set({ content: e.target.value }, 'content')} />
      <Slider label="字号" value={s.fontSize} min={12} max={400} onChange={(v) => set({ fontSize: v }, 'fs')} />
      <div className="prop-row two">
        <label>样式</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div className="seg">
            <button className={s.bold ? 'on' : ''} onClick={() => set({ bold: !s.bold })} title="加粗">
              <Bold size={13} />
            </button>
            <button className={s.italic ? 'on' : ''} onClick={() => set({ italic: !s.italic })} title="斜体">
              <Italic size={13} />
            </button>
          </div>
          <div className="seg">
            {(['left', 'center', 'right'] as const).map((al) => (
              <button key={al} className={s.align === al ? 'on' : ''} onClick={() => set({ align: al })}>
                {al === 'left' ? <AlignLeft size={13} /> : al === 'center' ? <AlignCenter size={13} /> : <AlignRight size={13} />}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="prop-row two">
        <label>颜色</label>
        <input type="color" value={s.color} onChange={(e) => set({ color: e.target.value }, 'color')} />
      </div>
      <div className="prop-row two">
        <label>描边</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="color" value={s.strokeColor} onChange={(e) => set({ strokeColor: e.target.value }, 'sc')} />
          <input type="range" min={0} max={20} value={s.strokeWidth} onChange={(e) => set({ strokeWidth: +e.target.value }, 'sw')} />
        </div>
      </div>
      <div className="prop-row two">
        <label>背景</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <label className="check">
            <input type="checkbox" checked={!!s.background} onChange={(e) => set({ background: e.target.checked ? '#000000' : '' })} />
            启用
          </label>
          {s.background && (
            <input type="color" value={s.background.startsWith('#') ? s.background.slice(0, 7) : '#000000'} onChange={(e) => set({ background: e.target.value }, 'bg')} />
          )}
        </div>
      </div>
    </div>
  );
}

function ClipInfo({ clip, asset }: { clip: Clip; asset?: MediaAsset }) {
  const fps = useEditor((s) => s.project.fps);
  return (
    <div className="prop-group">
      <div className="prop-group-title">片段信息</div>
      <div className="kv">
        <span className="k">名称</span>
        <span style={{ wordBreak: 'break-all' }}>{clip.name}</span>
        <span className="k">开始</span>
        <span>{formatTimecode(clip.start, fps)}</span>
        <span className="k">时长</span>
        <span>{formatTimecode(clip.duration, fps)}</span>
        {asset && (
          <>
            <span className="k">素材时长</span>
            <span>{asset.duration ? formatTimecode(asset.duration, fps) : '—'}</span>
          </>
        )}
        {asset?.width && (
          <>
            <span className="k">分辨率</span>
            <span>
              {asset.width}×{asset.height}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

function ProjectProps() {
  const p = useEditor((s) => s.project);
  const assetsCount = useEditor((s) => s.assetOrder.length);
  const up = useEditor((s) => s.updateProjectSettings);
  return (
    <>
      <div className="panel-title">草稿参数</div>
      <div className="right-body">
        <div className="prop-group">
          <div className="prop-row two">
            <label>草稿名称</label>
            <input className="num" style={{ textAlign: 'left' }} value={p.name} onChange={(e) => up({ name: e.target.value }, { key: 'name' })} />
          </div>
          <div className="prop-row two">
            <label>比例</label>
            <div className="chips">
              {RATIOS.map((r) => (
                <button key={r.label} className={`chip ${r.w === p.width && r.h === p.height ? 'on' : ''}`} onClick={() => up({ width: r.w, height: r.h })}>
                  {r.label}
                </button>
              ))}
            </div>
          </div>
          <div className="prop-row two">
            <label>分辨率</label>
            <span>
              {p.width} × {p.height}
            </span>
          </div>
          <div className="prop-row two">
            <label>帧率</label>
            <select className="sel" value={p.fps} onChange={(e) => up({ fps: +e.target.value })}>
              {[24, 25, 30, 50, 60].map((f) => (
                <option key={f} value={f}>
                  {f} fps
                </option>
              ))}
            </select>
          </div>
          <div className="prop-row two">
            <label>背景色</label>
            <input type="color" value={p.background} onChange={(e) => up({ background: e.target.value }, { key: 'bgc' })} />
          </div>
          <div className="prop-row two">
            <label>统计</label>
            <span style={{ color: 'var(--muted)' }}>
              {assetsCount} 个素材 · {p.clips.length} 个片段 · {p.tracks.length} 条轨道
            </span>
          </div>
        </div>
        <div className="info-box">
          <b>快速上手</b>
          <br />① 左侧「媒体」导入视频/图片/音频，拖到时间线
          <br />② 点击时间线标尺或空白处移动播放头
          <br />③ 点击时间线工具栏的 <b style={{ color: '#fca5a5' }}>录音</b>，在播放头处配音，自动生成音频轨道
          <br />④ 选中片段后可在这里调整画面、音量、变速等
          <br />⑤ 完成后点击右上角「导出」
        </div>
      </div>
    </>
  );
}
