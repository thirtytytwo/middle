import type { Adjust, Clip, MediaAsset, TextStyle, Transform } from '../types';
import { DEFAULT_IMAGE_DURATION, DEFAULT_TEXT_DURATION, uid } from '../utils';

export const defaultTransform = (): Transform => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 });
export const defaultAdjust = (): Adjust => ({ brightness: 0, contrast: 0, saturation: 0, blur: 0 });

export function createClipFromAsset(asset: MediaAsset, start = 0): Clip {
  const kind = asset.kind;
  const duration = kind === 'image' ? DEFAULT_IMAGE_DURATION : Math.max(0.1, asset.duration || DEFAULT_IMAGE_DURATION);
  return {
    id: uid('clip'),
    trackId: '',
    kind,
    assetId: asset.id,
    name: asset.name,
    start,
    duration,
    inPoint: 0,
    speed: 1,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    transform: defaultTransform(),
    adjust: kind === 'audio' ? undefined : defaultAdjust(),
  };
}

export interface TextPreset {
  id: string;
  label: string;
  style: Partial<TextStyle>;
}

export const defaultTextStyle = (): TextStyle => ({
  content: '默认文本',
  fontSize: 96,
  color: '#ffffff',
  fontFamily: '"PingFang SC","Microsoft YaHei",sans-serif',
  bold: false,
  italic: false,
  strokeColor: '#000000',
  strokeWidth: 0,
  background: '',
  align: 'center',
});

export const TEXT_PRESETS: TextPreset[] = [
  { id: 'default', label: '默认文本', style: {} },
  { id: 'title', label: '大标题', style: { content: '大标题', fontSize: 160, bold: true, strokeWidth: 6, strokeColor: '#000000' } },
  { id: 'subtitle', label: '字幕', style: { content: '这里是字幕', fontSize: 64, strokeWidth: 4, strokeColor: '#000000' } },
  { id: 'yellow', label: '综艺黄', style: { content: '综艺花字', fontSize: 120, bold: true, color: '#ffe14d', strokeWidth: 8, strokeColor: '#3b1f00' } },
  { id: 'pink', label: '粉色描边', style: { content: '可爱花字', fontSize: 110, bold: true, color: '#ffffff', strokeWidth: 8, strokeColor: '#ff4f9a' } },
  { id: 'label', label: '标签', style: { content: '标签文字', fontSize: 72, color: '#111111', background: '#22d3ee' } },
  { id: 'cyan', label: '霓虹青', style: { content: 'NEON', fontSize: 140, bold: true, italic: true, color: '#7cf7ff', strokeWidth: 4, strokeColor: '#0a3d62' } },
  { id: 'bubble', label: '黑底白字', style: { content: '黑底白字', fontSize: 72, color: '#ffffff', background: 'rgba(0,0,0,0.7)' } },
];

export function createTextClip(preset: TextPreset, start = 0, height = 1080): Clip {
  const style = { ...defaultTextStyle(), ...preset.style };
  const y = preset.id === 'subtitle' ? height * 0.35 : 0;
  return {
    id: uid('clip'),
    trackId: '',
    kind: 'text',
    name: style.content,
    start,
    duration: DEFAULT_TEXT_DURATION,
    inPoint: 0,
    speed: 1,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    transform: { ...defaultTransform(), y },
    text: style,
  };
}

export function hasAudioTrack(clip: Clip, asset?: MediaAsset): boolean {
  if (clip.kind === 'audio') return true;
  if (clip.kind === 'video') return !!asset?.hasAudio;
  return false;
}
