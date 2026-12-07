import { CheckCircle2, Info, XCircle } from 'lucide-react';
import { useEditor } from '../store/editor';

export function Toasts() {
  const toasts = useEditor((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.type}`}>
          {t.type === 'success' ? <CheckCircle2 size={15} color="#22d3ee" /> : t.type === 'error' ? <XCircle size={15} color="#f43f5e" /> : <Info size={15} />}
          {t.text}
        </div>
      ))}
    </div>
  );
}
