import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { useEditor } from '../store/editor';
import { useRecordOptions } from '../store/ui';
import { voiceRecorder } from '../engine/recorder';
import { formatTimecode } from '../utils';

/** Voice-over controls: device, options, level meter and record button. */
export function RecordControls({ compact = false }: { compact?: boolean }) {
  const recording = useEditor((s) => s.recording);
  const currentTime = useEditor((s) => s.currentTime);
  const fps = useEditor((s) => s.project.fps);
  const opts = useRecordOptions();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [level, setLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const raf = useRef(0);

  useEffect(() => {
    let alive = true;
    voiceRecorder.retain();
    voiceRecorder
      .openMic(opts)
      .then(async () => {
        if (!alive) return;
        setMicError(null);
        const list = await navigator.mediaDevices.enumerateDevices();
        if (alive) setDevices(list.filter((d) => d.kind === 'audioinput'));
      })
      .catch((e) => alive && setMicError(e?.name === 'NotAllowedError' ? '麦克风权限被拒绝' : e?.message || '无法打开麦克风'));
    const loop = () => {
      setLevel(voiceRecorder.level());
      raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
    return () => {
      alive = false;
      cancelAnimationFrame(raf.current);
      voiceRecorder.release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts.deviceId, opts.echoCancellation, opts.noiseSuppression]);

  const active = !!recording;
  const onToggle = () => {
    if (active) void voiceRecorder.stop();
    else void voiceRecorder.start(useRecordOptions.getState());
  };

  return (
    <div className="rec-card">
      {!compact && <div style={{ fontWeight: 600 }}>录音配音</div>}
      <div className="prop-row two">
        <label>输入设备</label>
        <select className="sel" value={opts.deviceId ?? ''} onChange={(e) => opts.set({ deviceId: e.target.value || undefined })} disabled={active}>
          <option value="">默认麦克风</option>
          {devices.map((d, i) => (
            <option key={d.deviceId || i} value={d.deviceId}>
              {d.label || `麦克风 ${i + 1}`}
            </option>
          ))}
        </select>
      </div>
      <div>
        <div className="level-meter">
          <div style={{ width: `${Math.round(Math.sqrt(level) * 100)}%` }} />
        </div>
        {micError && <div style={{ color: '#fda4af', fontSize: 12, marginTop: 6 }}>{micError}</div>}
      </div>
      <button className={`rec-big ${active ? 'on' : ''}`} onClick={onToggle} title={active ? '停止录音 (空格)' : '开始录音'}>
        {active ? <Square size={22} fill="white" /> : <Mic size={26} />}
      </button>
      <div style={{ textAlign: 'center', color: active ? '#fecaca' : 'var(--muted)', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
        {recording?.phase === 'countdown'
          ? `${recording.countdown} 秒后开始…`
          : recording?.phase === 'recording'
            ? `录音中 ${formatTimecode(recording.elapsed, fps)}（再次点击或按空格停止）`
            : recording?.phase === 'processing'
              ? '正在生成音频轨道…'
              : `将从播放头 ${formatTimecode(currentTime, fps)} 开始录音`}
      </div>
      <label className="check">
        <input type="checkbox" checked={opts.countdown} onChange={(e) => opts.set({ countdown: e.target.checked })} disabled={active} />
        3 秒倒计时
      </label>
      <label className="check">
        <input type="checkbox" checked={opts.muteOriginal} onChange={(e) => opts.set({ muteOriginal: e.target.checked })} disabled={active} />
        录音时静音时间线原声
      </label>
      <label className="check">
        <input type="checkbox" checked={opts.echoCancellation} onChange={(e) => opts.set({ echoCancellation: e.target.checked })} disabled={active} />
        回声消除
      </label>
      <label className="check">
        <input type="checkbox" checked={opts.noiseSuppression} onChange={(e) => opts.set({ noiseSuppression: e.target.checked })} disabled={active} />
        降噪
      </label>
    </div>
  );
}
