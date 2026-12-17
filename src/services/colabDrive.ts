import type {
  DriveStorageQuota,
  GeneratedOutput,
  GenerationMode,
  TranscriptRecord,
  VoiceProfile,
} from '../types/studio';
import {
  isHtmlPayload,
  normalizeHttpsColabUrl,
  parseBlobWithFallback,
  parseFriendlyError,
  parseJsonWithFallback,
} from './chatterboxApi';

export interface ColabDriveSnapshot {
  storage: DriveStorageQuota | null;
  voices: VoiceProfile[];
  outputs: GeneratedOutput[];
  transcripts: TranscriptRecord[];
}

async function fetchDirectSnapshot(cleanUrl: string): Promise<ColabDriveSnapshot> {
  const [storageRes, voicesRes, outputsRes, transcriptsRes] = await Promise.all([
    fetch(`${cleanUrl}/drive/storage`, { method: 'GET' }),
    fetch(`${cleanUrl}/drive/voices`, { method: 'GET' }),
    fetch(`${cleanUrl}/drive/outputs`, { method: 'GET' }),
    fetch(`${cleanUrl}/drive/transcripts`, { method: 'GET' }),
  ]);

  if (!voicesRes.ok || !outputsRes.ok || !transcriptsRes.ok) {
    throw new Error(
      'Your running Colab server is missing the Drive storage endpoints or returned an error. Run the latest script from Colab Setup.',
    );
  }

  const [storageText, voicesText, outputsText, transcriptsText] = await Promise.all([
    storageRes.ok ? storageRes.text() : Promise.resolve(''),
    voicesRes.text(),
    outputsRes.text(),
    transcriptsRes.text(),
  ]);

  if (
    isHtmlPayload(voicesRes, voicesText) ||
    isHtmlPayload(outputsRes, outputsText) ||
    isHtmlPayload(transcriptsRes, transcriptsText)
  ) {
    throw new Error(
      'Colab URL returned an HTML webpage instead of JSON. Paste the https://*.trycloudflare.com URL printed by Colab.',
    );
  }

  return {
    storage: storageText && !isHtmlPayload(storageRes, storageText) ? (JSON.parse(storageText) as DriveStorageQuota) : null,
    voices: JSON.parse(voicesText) as VoiceProfile[],
    outputs: JSON.parse(outputsText) as GeneratedOutput[],
    transcripts: JSON.parse(transcriptsText) as TranscriptRecord[],
  };
}

export async function fetchColabDriveSnapshot(colabUrl: string): Promise<ColabDriveSnapshot> {
  const cleanUrl = normalizeHttpsColabUrl(colabUrl);
  const res = await fetch('/api/chatterbox/drive/list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ colabUrl: cleanUrl }),
  });

  const text = await res.text().catch(() => '');
  if (res.ok && !isHtmlPayload(res, text)) {
    return JSON.parse(text) as ColabDriveSnapshot;
  }

  if (isHtmlPayload(res, text) || res.status === 404 || res.status === 405) {
    return fetchDirectSnapshot(cleanUrl);
  }

  throw new Error(await parseFriendlyError(res, text));
}

export async function uploadVoiceViaColab(
  colabUrl: string,
  audioBlob: Blob,
  options: {
    voiceName: string;
    notes: string;
    sourceType: 'upload' | 'mic';
    durationSec?: number;
    originalFileName?: string;
  },
): Promise<VoiceProfile> {
  const cleanUrl = normalizeHttpsColabUrl(colabUrl);
  const buildForm = (includeColabUrl: boolean) => {
    const form = new FormData();
    if (includeColabUrl) form.append('colabUrl', cleanUrl);
    form.append('audio', audioBlob, options.originalFileName || 'voice.webm');
    form.append('voiceName', options.voiceName);
    form.append('notes', options.notes);
    form.append('sourceType', options.sourceType);
    if (options.durationSec !== undefined) {
      form.append('durationSec', String(Math.round(options.durationSec * 10) / 10));
    }
    return form;
  };

  const res = await fetch('/api/chatterbox/drive/voices', {
    method: 'POST',
    body: buildForm(true),
  });

  return parseJsonWithFallback<VoiceProfile>(res, () =>
    fetch(`${cleanUrl}/drive/voices`, {
      method: 'POST',
      body: buildForm(false),
    }),
  );
}

export async function updateVoiceDetailsViaColab(
  colabUrl: string,
  fileName: string,
  voiceName: string,
  notes: string,
): Promise<void> {
  const cleanUrl = normalizeHttpsColabUrl(colabUrl);
  const res = await fetch('/api/chatterbox/drive/voices/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ colabUrl: cleanUrl, fileName, voiceName, notes }),
  });

  const text = await res.text().catch(() => '');
  if (res.ok && !isHtmlPayload(res, text)) return;

  if (isHtmlPayload(res, text) || res.status === 404 || res.status === 405) {
    const form = new FormData();
    form.append('voiceName', voiceName);
    form.append('notes', notes);
    const directRes = await fetch(`${cleanUrl}/drive/voices/${encodeURIComponent(fileName)}`, {
      method: 'PATCH',
      body: form,
    });
    if (!directRes.ok) throw new Error(await parseFriendlyError(directRes));
    return;
  }

  throw new Error(await parseFriendlyError(res, text));
}

export async function uploadOutputViaColab(
  colabUrl: string,
  wavBlob: Blob,
  options: {
    outputTitle: string;
    mode: GenerationMode;
    targetVoiceName: string;
    exaggeration?: number;
    cfgWeight?: number;
    temperature?: number;
    transcriptFileId?: string;
  },
): Promise<GeneratedOutput> {
  const cleanUrl = normalizeHttpsColabUrl(colabUrl);
  const buildForm = (includeColabUrl: boolean) => {
    const form = new FormData();
    if (includeColabUrl) form.append('colabUrl', cleanUrl);
    form.append('audio', wavBlob, 'output.wav');
    form.append('outputTitle', options.outputTitle);
    form.append('mode', options.mode);
    form.append('targetVoiceName', options.targetVoiceName);
    if (options.exaggeration !== undefined) form.append('exaggeration', String(options.exaggeration));
    if (options.cfgWeight !== undefined) form.append('cfgWeight', String(options.cfgWeight));
    if (options.temperature !== undefined) form.append('temperature', String(options.temperature));
    if (options.transcriptFileId) form.append('transcriptFileId', options.transcriptFileId);
    return form;
  };

  const res = await fetch('/api/chatterbox/drive/outputs', {
    method: 'POST',
    body: buildForm(true),
  });

  return parseJsonWithFallback<GeneratedOutput>(res, () =>
    fetch(`${cleanUrl}/drive/outputs`, {
      method: 'POST',
      body: buildForm(false),
    }),
  );
}

export async function uploadTranscriptViaColab(
  colabUrl: string,
  text: string,
  options: {
    title: string;
    engine: 'faster-whisper' | 'browser' | 'handy';
    language?: string;
    durationSec?: number;
    mode?: GenerationMode;
  },
): Promise<TranscriptRecord> {
  const cleanUrl = normalizeHttpsColabUrl(colabUrl);
  const res = await fetch('/api/chatterbox/drive/transcripts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      colabUrl: cleanUrl,
      text,
      title: options.title,
      engine: options.engine,
      language: options.language || '',
      durationSec: options.durationSec ?? 0,
      mode: options.mode || 'transcribe',
    }),
  });

  return parseJsonWithFallback<TranscriptRecord>(res, () => {
    const form = new FormData();
    form.append('text', text);
    form.append('title', options.title);
    form.append('engine', options.engine);
    form.append('language', options.language || '');
    form.append('durationSec', options.durationSec ? String(options.durationSec) : '');
    form.append('mode', options.mode || 'transcribe');
    return fetch(`${cleanUrl}/drive/transcripts`, {
      method: 'POST',
      body: form,
    });
  });
}

export async function downloadFileViaColab(
  colabUrl: string,
  folder: 'Voices' | 'Outputs' | 'Transcripts',
  fileName: string,
): Promise<Blob> {
  const cleanUrl = normalizeHttpsColabUrl(colabUrl);
  const res = await fetch('/api/chatterbox/drive/file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ colabUrl: cleanUrl, folder, fileName }),
  });

  return parseBlobWithFallback(res, () =>
    fetch(`${cleanUrl}/drive/file/${encodeURIComponent(folder)}/${encodeURIComponent(fileName)}`, {
      method: 'GET',
    }),
  );
}

export async function deleteFileViaColab(
  colabUrl: string,
  folder: 'Voices' | 'Outputs' | 'Transcripts',
  fileName: string,
): Promise<void> {
  const cleanUrl = normalizeHttpsColabUrl(colabUrl);
  const res = await fetch('/api/chatterbox/drive/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ colabUrl: cleanUrl, folder, fileName }),
  });

  const text = await res.text().catch(() => '');
  if (res.ok && !isHtmlPayload(res, text)) return;

  if (isHtmlPayload(res, text) || res.status === 404 || res.status === 405) {
    const directRes = await fetch(
      `${cleanUrl}/drive/file/${encodeURIComponent(folder)}/${encodeURIComponent(fileName)}`,
      { method: 'DELETE' },
    );
    if (!directRes.ok) throw new Error(await parseFriendlyError(directRes));
    return;
  }

  throw new Error(await parseFriendlyError(res, text));
}
