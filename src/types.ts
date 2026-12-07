export type MediaKind = 'video' | 'audio' | 'image';

export interface MediaAsset {
  id: string;
  name: string;
  kind: MediaKind;
  mime: string;
  /** seconds; for images this is 0 (unbounded) */
  duration: number;
  width?: number;
  height?: number;
  /** runtime object URL */
  url: string;
  /** filmstrip thumbnails (data URLs), evenly spaced every `thumbInterval` sec */
  thumbnails?: string[];
  thumbInterval?: number;
  /** cover thumbnail for library */
  cover?: string;
  /** normalized waveform peaks (0..1), PEAKS_PER_SEC per second */
  peaks?: number[];
  hasAudio: boolean;
  /** created by voice-over recording */
  isRecording?: boolean;
  createdAt: number;
  /** still processing (thumbnails / audio decoding) */
  processing?: boolean;
  /** failed to load */
  error?: string;
}

export type TrackKind = 'video' | 'audio' | 'text';

export interface Track {
  id: string;
  kind: TrackKind;
  name?: string;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
  main?: boolean;
  /** track created by voice-over */
  voiceover?: boolean;
}

export interface Transform {
  /** offset from canvas center in project pixels */
  x: number;
  y: number;
  scale: number;
  /** degrees */
  rotation: number;
  opacity: number;
}

export interface Adjust {
  brightness: number; // -100..100
  contrast: number; // -100..100
  saturation: number; // -100..100
  blur: number; // 0..20 px
}

export interface TextStyle {
  content: string;
  fontSize: number;
  color: string;
  fontFamily: string;
  bold: boolean;
  italic: boolean;
  strokeColor: string;
  strokeWidth: number;
  background: string; // '' for none
  align: 'left' | 'center' | 'right';
}

export type ClipKind = 'video' | 'audio' | 'image' | 'text';

export interface Clip {
  id: string;
  trackId: string;
  kind: ClipKind;
  assetId?: string;
  name: string;
  /** timeline start (s) */
  start: number;
  /** timeline duration (s) */
  duration: number;
  /** source offset (s) */
  inPoint: number;
  speed: number;
  /** 0..2 */
  volume: number;
  /** audio fades (s) */
  fadeIn: number;
  fadeOut: number;
  transform: Transform;
  adjust?: Adjust;
  text?: TextStyle;
}

export interface Project {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  background: string;
  tracks: Track[];
  clips: Clip[];
}

export interface Snapshot {
  project: Project;
  selection: string[];
}
