import { Check, Download, FilePlus2, Keyboard, Loader2, Redo2, Undo2 } from 'lucide-react';
import { useEditor } from '../store/editor';
import { newProject } from '../core/session';

export function TopBar({ onExport, onShortcuts }: { onExport: () => void; onShortcuts: () => void }) {
  const name = useEditor((s) => s.project.name);
  const saveStatus = useEditor((s) => s.saveStatus);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const hasClips = useEditor((s) => s.project.clips.length > 0);
  const st = useEditor.getState;

  return (
    <div className="topbar">
      <div className="logo">
        <svg className="logo-mark" viewBox="0 0 64 64">
          <rect width="64" height="64" rx="14" fill="#1f1f23" />
          <path d="M18 18l16 10-16 10z" fill="#22d3ee" />
          <path d="M32 28l16 10-16 10z" fill="#f472b6" />
        </svg>
        Vibe剪映
      </div>
      <div className="menu">
        <button
          className="btn ghost small"
          title="新建草稿（清空当前草稿）"
          onClick={() => {
            if (confirm('新建草稿将清空当前时间线和素材，确定吗？')) void newProject();
          }}
        >
          <FilePlus2 size={14} /> 新建
        </button>
        <button className="icon-btn" title="撤销 (Ctrl+Z)" disabled={!canUndo} onClick={() => st().undo()}>
          <Undo2 size={16} />
        </button>
        <button className="icon-btn" title="重做 (Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => st().redo()}>
          <Redo2 size={16} />
        </button>
      </div>
      <div className="topbar-center">
        <input
          className="project-name"
          value={name}
          onChange={(e) => st().updateProjectSettings({ name: e.target.value }, { key: 'name' })}
          spellCheck={false}
        />
        <span className="save-status">
          {saveStatus === 'saving' ? (
            <>
              <Loader2 size={12} className="spin" /> 保存中
            </>
          ) : saveStatus === 'saved' ? (
            <>
              <Check size={12} /> 已自动保存到本地
            </>
          ) : null}
        </span>
      </div>
      <div className="topbar-right">
        <button className="btn ghost small" onClick={onShortcuts} title="快捷键">
          <Keyboard size={14} /> 快捷键
        </button>
        <button className="btn primary" onClick={onExport} disabled={!hasClips}>
          <Download size={15} /> 导出
        </button>
      </div>
    </div>
  );
}
