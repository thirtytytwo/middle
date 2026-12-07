import { useRef, useState } from 'react';
import { AudioLines, Film, ImageIcon, Loader2, Mic, Music, Plus, Trash2, Type, Upload } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useEditor, type LeftTab } from '../store/editor';
import { importFiles } from '../core/media';
import { TEXT_PRESETS, defaultTextStyle } from '../core/clips';
import { dragPayload } from '../store/ui';
import { formatDuration } from '../utils';
import { RecordControls } from './RecordControls';
import type { MediaAsset } from '../types';

const TABS: { id: LeftTab; label: string; icon: React.ReactNode }[] = [
  { id: 'media', label: '媒体', icon: <Film size={18} /> },
  { id: 'audio', label: '音频', icon: <Music size={18} /> },
  { id: 'text', label: '文本', icon: <Type size={18} /> },
  { id: 'record', label: '录音', icon: <Mic size={18} /> },
];

export function LeftPanel() {
  const tab = useEditor((s) => s.leftTab);
  const setTab = useEditor((s) => s.setLeftTab);
  return (
    <div className="panel panel-left">
      <div className="left-tabs">
        {TABS.map((t) => (
          <button key={t.id} className={`left-tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>
      <div className="left-body">
        {tab === 'media' && <MediaTab />}
        {tab === 'audio' && <AudioTab />}
        {tab === 'text' && <TextTab />}
        {tab === 'record' && <RecordTab />}
      </div>
    </div>
  );
}

function ImportZone({ accept, label }: { accept: string; label: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      className={`import-zone ${over ? 'dragover' : ''}`}
      onClick={() => input.current?.click()}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types).includes('Files')) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void importFiles(e.dataTransfer.files);
      }}
    >
      <div className="big">
        <Upload size={16} /> {label}
      </div>
      <div style={{ fontSize: 12 }}>点击选择或将文件拖拽到这里</div>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) void importFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </div>
  );
}

function useUsedAssets() {
  return useEditor((s) => {
    const set = new Set<string>();
    for (const c of s.project.clips) if (c.assetId) set.add(c.assetId);
    return [...set].sort().join('|');
  });
}

function startAssetDrag(e: React.DragEvent, a: MediaAsset) {
  dragPayload.assetId = a.id;
  dragPayload.textPresetId = undefined;
  e.dataTransfer.setData('application/x-vibe-asset', a.id);
  e.dataTransfer.effectAllowed = 'copy';
}

function MediaTab() {
  const assets = useEditor(useShallow((s) => s.assetOrder.map((id) => s.assets[id]).filter((a) => a && a.kind !== 'audio')));
  const used = useUsedAssets();
  const usedSet = new Set(used.split('|'));
  return (
    <>
      <ImportZone accept="video/*,image/*,audio/*" label="导入素材" />
      <div className="section-title">
        <span>本地素材（{assets.length}）</span>
      </div>
      {assets.length === 0 ? (
        <div className="empty-hint">
          支持导入视频（mp4 / webm / mov）、图片和音频
          <br />
          导入后拖动到下方时间线，或点击 <b>+</b> 添加到主轨
        </div>
      ) : (
        <div className="media-grid">
          {assets.map((a) => (
            <MediaItem key={a.id} asset={a} used={usedSet.has(a.id)} />
          ))}
        </div>
      )}
    </>
  );
}

function MediaItem({ asset: a, used }: { asset: MediaAsset; used: boolean }) {
  const st = useEditor.getState;
  return (
    <div
      className={`media-item ${used ? 'used' : ''}`}
      draggable={!a.processing && !a.error}
      onDragStart={(e) => startAssetDrag(e, a)}
      onDragEnd={() => (dragPayload.assetId = undefined)}
      onDoubleClick={() => st().addAssetToTimeline(a.id)}
      title={`${a.name}\n双击或点击 + 添加到时间线`}
    >
      <div className="media-thumb" style={a.cover ? { backgroundImage: `url(${a.cover})` } : undefined}>
        {!a.cover && (a.kind === 'image' ? <ImageIcon size={22} /> : <Film size={22} />)}
        {a.kind === 'video' && a.duration > 0 && <span className="media-dur">{formatDuration(a.duration)}</span>}
        {a.kind === 'image' && <span className="media-dur">图片</span>}
        {a.processing && !a.duration && (
          <div className="media-processing">
            <Loader2 size={18} className="spin" />
          </div>
        )}
        {a.error && <div className="media-error">{a.error}</div>}
      </div>
      <div className="media-name">{a.name}</div>
      <div className="media-actions">
        <button
          className="media-action"
          title="删除素材"
          onClick={(e) => {
            e.stopPropagation();
            if (!used || confirm('该素材已在时间线中使用，删除素材将同时移除相关片段，确定吗？')) st().removeAsset(a.id);
          }}
        >
          <Trash2 size={12} />
        </button>
        {!a.error && (
          <button
            className="media-action add"
            title="添加到时间线"
            onClick={(e) => {
              e.stopPropagation();
              st().addAssetToTimeline(a.id);
            }}
          >
            <Plus size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

function AudioRow({ a }: { a: MediaAsset }) {
  const st = useEditor.getState;
  return (
    <div
      className="audio-row"
      draggable={!a.error && !a.processing}
      onDragStart={(e) => startAssetDrag(e, a)}
      onDragEnd={() => (dragPayload.assetId = undefined)}
      onDoubleClick={() => st().addAssetToTimeline(a.id)}
    >
      <div className={`audio-icon ${a.isRecording ? 'voice' : ''}`}>{a.isRecording ? <Mic size={18} /> : <AudioLines size={18} />}</div>
      <div className="audio-meta">
        <div className="n">{a.name}</div>
        <div className="d">{a.error ? a.error : a.processing ? '解析中…' : formatDuration(a.duration)}</div>
      </div>
      <button className="icon-btn sm" title="删除" onClick={() => st().removeAsset(a.id)}>
        <Trash2 size={13} />
      </button>
      {!a.error && (
        <button className="icon-btn sm" title="在播放头处添加到音频轨道" onClick={() => st().addAssetToTimeline(a.id)}>
          <Plus size={15} />
        </button>
      )}
    </div>
  );
}

function AudioTab() {
  const audios = useEditor(useShallow((s) => s.assetOrder.map((id) => s.assets[id]).filter((a) => a && a.kind === 'audio')));
  const music = audios.filter((a) => !a.isRecording);
  const recs = audios.filter((a) => a.isRecording);
  return (
    <>
      <ImportZone accept="audio/*" label="导入音乐 / 音效" />
      <div className="section-title">
        <span>音乐（{music.length}）</span>
      </div>
      {music.length === 0 ? (
        <div className="empty-hint">导入的音频会出现在这里，拖到时间线生成音频轨道</div>
      ) : (
        <div className="audio-list">
          {music.map((a) => (
            <AudioRow key={a.id} a={a} />
          ))}
        </div>
      )}
      <div className="section-title" style={{ marginTop: 18 }}>
        <span>我的录音（{recs.length}）</span>
        <button className="btn small" onClick={() => useEditor.getState().setLeftTab('record')}>
          <Mic size={12} /> 去录音
        </button>
      </div>
      {recs.length === 0 ? (
        <div className="empty-hint">还没有录音。把播放头移动到任意位置，点击时间线上方的「录音」即可配音</div>
      ) : (
        <div className="audio-list">
          {recs.map((a) => (
            <AudioRow key={a.id} a={a} />
          ))}
        </div>
      )}
    </>
  );
}

function TextTab() {
  const st = useEditor.getState;
  const base = defaultTextStyle();
  return (
    <>
      <div className="section-title">
        <span>文字模板（点击添加到播放头 / 拖到时间线）</span>
      </div>
      <div className="text-grid">
        {TEXT_PRESETS.map((p) => {
          const s = { ...base, ...p.style };
          return (
            <div
              key={p.id}
              className="text-preset"
              draggable
              onDragStart={(e) => {
                dragPayload.textPresetId = p.id;
                dragPayload.assetId = undefined;
                e.dataTransfer.setData('application/x-vibe-text', p.id);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onDragEnd={() => (dragPayload.textPresetId = undefined)}
              onClick={() => st().addText(p)}
            >
              <span
                style={{
                  color: s.color,
                  fontWeight: s.bold ? 700 : 400,
                  fontStyle: s.italic ? 'italic' : 'normal',
                  WebkitTextStroke: s.strokeWidth ? `${Math.min(3, s.strokeWidth / 2)}px ${s.strokeColor}` : undefined,
                  paintOrder: 'stroke fill',
                  background: s.background || undefined,
                  padding: s.background ? '2px 8px' : undefined,
                  borderRadius: 4,
                  fontSize: 18,
                }}
              >
                {p.id === 'default' ? '默认文本' : s.content}
              </span>
              <span className="lbl">{p.label}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}

function RecordTab() {
  const recs = useEditor(useShallow((s) => s.assetOrder.map((id) => s.assets[id]).filter((a) => a && a.isRecording)));
  return (
    <>
      <div className="info-box" style={{ marginBottom: 12 }}>
        <b>如何配音：</b>在时间线上点击或拖动播放头到需要配音的位置，点击下方红色按钮开始录音。录音时视频会同步播放，停止后自动在该位置生成
        <b>音频轨道</b>。
      </div>
      <RecordControls />
      <div className="section-title" style={{ marginTop: 16 }}>
        <span>我的录音（{recs.length}）</span>
      </div>
      <div className="audio-list">
        {recs.map((a) => (
          <AudioRow key={a.id} a={a} />
        ))}
      </div>
    </>
  );
}
