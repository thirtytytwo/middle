import { useState } from 'react';
import { AudioLines, Clapperboard, X } from 'lucide-react';
import { useEditor } from '../store/editor';
import { engine } from '../engine/engine';
import { projectDuration } from '../core/timeline';
import { downloadBlob, formatTimecode } from '../utils';

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project);
  const [phase, setPhase] = useState<'choose' | 'running' | 'done' | 'error'>('choose');
  const [progress, setProgress] = useState(0);
  const [kind, setKind] = useState<'video' | 'audio'>('video');
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<{ blob: Blob; name: string } | null>(null);
  const duration = projectDuration(project);
  const fmt = engine.pickVideoMime();
  const safeName = (project.name || '未命名').replace(/[\\/:*?"<>|]/g, '_');

  const runVideo = async () => {
    setKind('video');
    setPhase('running');
    setProgress(0);
    useEditor.setState({ exporting: { progress: 0, kind: 'video' } });
    try {
      const r = await engine.exportVideo((p) => setProgress(p));
      if (!r) {
        setPhase('choose');
        return;
      }
      const name = `${safeName}.${r.ext}`;
      setResult({ blob: r.blob, name });
      downloadBlob(r.blob, name);
      setPhase('done');
    } catch (e: any) {
      setMessage(e?.message || String(e));
      setPhase('error');
    } finally {
      useEditor.setState({ exporting: null });
    }
  };

  const runAudio = async () => {
    setKind('audio');
    setPhase('running');
    setProgress(0.3);
    try {
      const blob = await engine.exportAudioWav();
      const name = `${safeName}.wav`;
      setResult({ blob, name });
      downloadBlob(blob, name);
      setProgress(1);
      setPhase('done');
    } catch (e: any) {
      setMessage(e?.message || String(e));
      setPhase('error');
    }
  };

  return (
    <div className="modal-mask">
      <div className="modal">
        <h3>
          导出
          {phase !== 'running' && (
            <button className="icon-btn sm" onClick={onClose}>
              <X size={15} />
            </button>
          )}
        </h3>
        {phase === 'choose' && (
          <div className="export-options">
            <div className="kv" style={{ marginBottom: 6 }}>
              <span className="k">分辨率</span>
              <span>
                {project.width} × {project.height} · {project.fps} fps
              </span>
              <span className="k">时长</span>
              <span>{formatTimecode(duration, project.fps)}</span>
            </div>
            <div className="export-card" onClick={runVideo}>
              <div className="ic">
                <Clapperboard size={20} />
              </div>
              <div>
                <div className="t">导出视频（{fmt?.ext.toUpperCase() ?? '不支持'}）</div>
                <div className="d">实时渲染画面与所有音频轨道（含配音），导出期间请保持页面在前台</div>
              </div>
            </div>
            <div className="export-card" onClick={runAudio}>
              <div className="ic">
                <AudioLines size={20} />
              </div>
              <div>
                <div className="t">仅导出音频（WAV）</div>
                <div className="d">离线快速混音所有音频轨道（音乐、视频原声、配音）</div>
              </div>
            </div>
          </div>
        )}
        {phase === 'running' && (
          <>
            <div>{kind === 'video' ? '正在渲染视频…' : '正在混音…'}</div>
            <div className="progress">
              <div style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <div style={{ color: 'var(--muted)', fontSize: 12 }}>{Math.round(progress * 100)}%</div>
            {kind === 'video' && (
              <div className="actions">
                <button className="btn" onClick={() => engine.cancelExport()}>
                  取消
                </button>
              </div>
            )}
          </>
        )}
        {phase === 'done' && result && (
          <>
            <div>导出完成：{result.name}（{(result.blob.size / 1024 / 1024).toFixed(2)} MB）</div>
            <div className="actions">
              <button className="btn" onClick={() => downloadBlob(result.blob, result.name)}>
                重新下载
              </button>
              <button className="btn primary" onClick={onClose}>
                完成
              </button>
            </div>
          </>
        )}
        {phase === 'error' && (
          <>
            <div style={{ color: '#fda4af' }}>导出失败：{message}</div>
            <div className="actions">
              <button className="btn" onClick={() => setPhase('choose')}>
                返回
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
