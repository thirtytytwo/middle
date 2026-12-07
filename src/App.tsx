import { useEffect, useRef, useState } from 'react';
import { TopBar } from './components/TopBar';
import { LeftPanel } from './components/LeftPanel';
import { Preview } from './components/Preview';
import { RightPanel } from './components/RightPanel';
import { Timeline } from './components/timeline/Timeline';
import { Toasts } from './components/Toasts';
import { ExportDialog } from './components/ExportDialog';
import { ShortcutsDialog } from './components/ShortcutsDialog';
import { useKeyboard } from './hooks/useKeyboard';
import { restoreSession, startAutosave } from './core/session';
import { importFiles } from './core/media';
import { useEditor } from './store/editor';

export default function App() {
  const [timelineH, setTimelineH] = useState(() => Math.round(window.innerHeight * 0.4));
  const [dragging, setDragging] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [fileDrag, setFileDrag] = useState(false);
  const dragDepth = useRef(0);
  useKeyboard();

  useEffect(() => {
    let alive = true;
    restoreSession()
      .then((had) => {
        if (alive && had) useEditor.getState().toast('已恢复上次的草稿', 'success');
      })
      .finally(() => startAutosave());
    return () => {
      alive = false;
    };
  }, []);

  // resize timeline
  const onResizeDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = timelineH;
    setDragging(true);
    const move = (ev: PointerEvent) => {
      const h = startH - (ev.clientY - startY);
      setTimelineH(Math.max(170, Math.min(window.innerHeight - 260, h)));
    };
    const up = () => {
      setDragging(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // global OS file drop (outside the timeline / library)
  const isFileDrag = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  return (
    <div
      className="app"
      onDragEnter={(e) => {
        if (!isFileDrag(e)) return;
        dragDepth.current++;
        setFileDrag(true);
      }}
      onDragLeave={(e) => {
        if (!isFileDrag(e)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setFileDrag(false);
      }}
      onDragOver={(e) => {
        if (isFileDrag(e)) e.preventDefault();
      }}
      onDrop={(e) => {
        dragDepth.current = 0;
        setFileDrag(false);
        if (!isFileDrag(e) || e.defaultPrevented) return;
        e.preventDefault();
        void importFiles(e.dataTransfer.files);
      }}
    >
      <TopBar onExport={() => setExportOpen(true)} onShortcuts={() => setShortcutsOpen(true)} />
      <div className="workspace">
        <LeftPanel />
        <Preview />
        <RightPanel />
      </div>
      <div className={`h-resizer ${dragging ? 'drag' : ''}`} onPointerDown={onResizeDown} title="拖动调整时间线高度" />
      <Timeline height={timelineH} />
      <Toasts />
      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      {fileDrag && <div className="global-drop">松开鼠标导入素材</div>}
    </div>
  );
}
