import { useEditor } from '../store/editor';
import { engine } from '../engine/engine';
import { blobs, processAsset } from './media';
import { clearAll, deleteBlob, getBlob, loadState, saveState } from './persist';
import type { MediaAsset } from '../types';

let timer: ReturnType<typeof setTimeout> | null = null;
let started = false;

export async function restoreSession(): Promise<boolean> {
  const st = useEditor.getState();
  const saved = await loadState();
  if (!saved || !saved.project) {
    useEditor.setState({ loaded: true });
    return false;
  }
  const assets: MediaAsset[] = [];
  const needsProcessing: MediaAsset[] = [];
  for (const meta of saved.assets) {
    const blob = await getBlob(meta.id);
    if (!blob) continue;
    blobs.set(meta.id, blob);
    const a: MediaAsset = { ...meta, url: URL.createObjectURL(blob) };
    if (a.processing || (a.kind !== 'image' && !a.duration)) needsProcessing.push(a);
    assets.push(a);
  }
  const ids = new Set(assets.map((a) => a.id));
  const project = { ...saved.project, clips: saved.project.clips.filter((c) => !c.assetId || ids.has(c.assetId)) };
  st.loadProject(project, assets);
  // decode audio in the background
  for (const a of assets) {
    if (needsProcessing.includes(a)) void processAsset(a, blobs.get(a.id)!);
    else if (a.kind === 'audio' || (a.kind === 'video' && a.hasAudio)) void engine.decodeAudio(a.id, blobs.get(a.id)!).then(() => engine.requestRender());
  }
  return assets.length > 0 || project.clips.length > 0;
}

export function startAutosave() {
  if (started) return;
  started = true;
  useEditor.subscribe((s, prev) => {
    if (s.project === prev.project && s.assets === prev.assets) return;
    // removed assets → delete blobs
    for (const id of Object.keys(prev.assets)) {
      if (!s.assets[id]) {
        blobs.delete(id);
        engine.forgetAsset(id);
        void deleteBlob(id);
      }
    }
    if (timer) clearTimeout(timer);
    useEditor.setState({ saveStatus: 'saving' });
    timer = setTimeout(async () => {
      const cur = useEditor.getState();
      try {
        await saveState(cur.project, cur.assetOrder.map((id) => cur.assets[id]).filter(Boolean));
        useEditor.setState({ saveStatus: 'saved' });
      } catch (e) {
        console.warn('autosave failed', e);
        useEditor.setState({ saveStatus: 'idle' });
      }
    }, 800);
  });
}

export async function newProject() {
  engine.pause();
  const st = useEditor.getState();
  for (const id of st.assetOrder) engine.forgetAsset(id);
  blobs.clear();
  await clearAll();
  st.resetProject();
}
