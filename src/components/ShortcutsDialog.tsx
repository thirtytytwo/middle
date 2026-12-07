import { X } from 'lucide-react';

const ROWS: [string, string][] = [
  ['播放 / 暂停（录音中：停止录音）', '空格'],
  ['分割片段', 'Ctrl + B'],
  ['删除选中片段', 'Delete / Backspace'],
  ['撤销 / 重做', 'Ctrl + Z / Ctrl + Shift + Z'],
  ['复制 / 粘贴（粘贴到播放头）', 'Ctrl + C / Ctrl + V'],
  ['复制片段到其后', 'Ctrl + D'],
  ['全选片段', 'Ctrl + A'],
  ['上一帧 / 下一帧', '← / →'],
  ['后退 / 前进 1 秒', 'Shift + ← / →'],
  ['跳到开头 / 结尾', 'Home / End'],
  ['时间线放大 / 缩小', 'Ctrl + = / Ctrl + -（或 Ctrl + 滚轮）'],
  ['开始 / 停止录音配音', 'R'],
  ['取消选择 / 取消录音', 'Esc'],
];

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>
          快捷键
          <button className="icon-btn sm" onClick={onClose}>
            <X size={15} />
          </button>
        </h3>
        <div className="shortcut-table">
          {ROWS.map(([a, b]) => (
            <div key={a} style={{ display: 'contents' }}>
              <span>{a}</span>
              <span>
                <kbd>{b}</kbd>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
