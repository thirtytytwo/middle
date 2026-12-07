import { create } from 'zustand';
import type { RecordOptions } from '../engine/recorder';

const KEY = 'vibe-jianying:recopts';

function load(): RecordOptions {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { countdown: true, muteOriginal: false, echoCancellation: true, noiseSuppression: true, ...v };
  } catch {
    return { countdown: true, muteOriginal: false, echoCancellation: true, noiseSuppression: true };
  }
}

export const useRecordOptions = create<RecordOptions & { set: (p: Partial<RecordOptions>) => void }>((set, get) => ({
  ...load(),
  set: (p) => {
    set(p);
    const { set: _s, ...rest } = { ...get() };
    localStorage.setItem(KEY, JSON.stringify(rest));
  },
}));

/** drag payload shared between library and timeline (dataTransfer is unreadable during dragover) */
export const dragPayload: { assetId?: string; textPresetId?: string } = {};
