export type StudioView = 'console' | 'voices' | 'outputs' | 'colab';

export type GenerationMode = 'tts' | 'transcribe' | 'vc';

export interface DriveFolderIds {
  rootId: string;
  voicesId: string;
  outputsId: string;
  transcriptsId: string;
}

export interface DriveStorageQuota {
  usageBytes: number;
  limitBytes: number;
}

export interface VoiceProfile {
  id: string;
  name: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  notes: string;
  sourceType: 'upload' | 'mic';
  durationSec?: number;
  createdTime: string;
  webViewLink?: string;
}

export interface GeneratedOutput {
  id: string;
  name: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  mode: GenerationMode;
  targetVoiceName: string;
  exaggeration?: number;
  cfgWeight?: number;
  temperature?: number;
  scriptPreview?: string;
  transcriptFileId?: string;
  createdTime: string;
  webViewLink?: string;
}

export interface TranscriptRecord {
  id: string;
  title: string;
  fileName: string;
  sizeBytes: number;
  engine: 'faster-whisper' | 'browser' | 'handy';
  language?: string;
  durationSec?: number;
  mode?: GenerationMode;
  createdTime: string;
  webViewLink?: string;
}

export interface ColabHealthStatus {
  ok: boolean;
  device: string;
  gpuName?: string;
  ttsLoaded: boolean;
  vcLoaded: boolean;
  whisperLoaded: boolean;
  whisperModel?: string;
  sampleRate?: number;
  driveMounted?: boolean;
  nvidiaGpuDetected?: boolean;
  statusMessage?: string;
  loadError?: string | null;
}

export interface LocalAudioDraft {
  blob: Blob;
  url: string;
  fileName: string;
  mimeType: string;
  durationSec: number;
  sourceType: 'upload' | 'mic';
}

export interface ConfirmationRequest {
  title: string;
  description: string;
  itemName?: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<void>;
}
