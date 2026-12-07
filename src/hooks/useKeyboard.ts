import { useEffect } from 'react';
import { useEditor } from '../store/editor';
import { engine } from '../engine/engine';
import { voiceRecorder } from '../engine/recorder';
import { useRecordOptions } from '../store/ui';
import { projectDuration } from '../core/timeline';

function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || el.isContentEditable) return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['range', 'checkbox', 'radio', 'color', 'button'].includes(type);
  }
  if (tag === 'SELECT') return true;
  return false;
}

export function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      const s = useEditor.getState();
      if (s.exporting) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const fps = s.project.fps || 30;

      if (s.recording) {
        if (e.code === 'Space' || k === 'r') {
          e.preventDefault();
          void voiceRecorder.stop();
        } else if (k === 'escape') {
          e.preventDefault();
          voiceRecorder.cancel();
          s.toast('已取消录音');
        }
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
        engine.toggle();
      } else if (ctrl && k === 'b') {
        e.preventDefault();
        s.splitAtPlayhead();
      } else if (k === 'delete' || k === 'backspace') {
        e.preventDefault();
        s.deleteSelected();
      } else if (ctrl && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        s.undo();
      } else if ((ctrl && k === 'z' && e.shiftKey) || (ctrl && k === 'y')) {
        e.preventDefault();
        s.redo();
      } else if (ctrl && k === 'c') {
        s.copySelected();
      } else if (ctrl && k === 'v') {
        e.preventDefault();
        s.paste();
      } else if (ctrl && k === 'd') {
        e.preventDefault();
        s.duplicateSelected();
      } else if (ctrl && k === 'a') {
        e.preventDefault();
        s.select(s.project.clips.map((c) => c.id));
      } else if (k === 'arrowleft' || k === 'arrowright') {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 1 / fps;
        const t = engine.getTime() + (k === 'arrowleft' ? -step : step);
        engine.seek(Math.max(0, Math.round(t * fps) / fps));
      } else if (k === 'home') {
        e.preventDefault();
        engine.seek(0);
      } else if (k === 'end') {
        e.preventDefault();
        engine.seek(projectDuration(s.project));
      } else if (ctrl && (k === '=' || k === '+')) {
        e.preventDefault();
        s.setPxPerSec(s.pxPerSec * 1.4);
      } else if (ctrl && k === '-') {
        e.preventDefault();
        s.setPxPerSec(s.pxPerSec / 1.4);
      } else if (k === 'escape') {
        s.select([]);
      } else if (k === 'r' && !ctrl) {
        e.preventDefault();
        void voiceRecorder.start(useRecordOptions.getState());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
