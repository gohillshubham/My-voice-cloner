import type {
  DriveFolderIds,
  DriveStorageQuota,
  GeneratedOutput,
  GenerationMode,
  TranscriptRecord,
  VoiceProfile,
} from '../types/studio';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export const STUDIO_ROOT_FOLDER_NAME = 'Chatterbox Studio';
export const VOICES_FOLDER_NAME = 'Voices';
export const OUTPUTS_FOLDER_NAME = 'Outputs';
export const TRANSCRIPTS_FOLDER_NAME = 'Transcripts';

export class DriveAuthError extends Error {
  constructor(message = 'Your Google Drive session expired. Please sign in again.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export class DriveApiDisabledError extends Error {
  activationUrl: string | null;

  constructor(message: string, activationUrl: string | null = null) {
    super(message);
    this.name = 'DriveApiDisabledError';
    this.activationUrl = activationUrl;
  }
}

async function driveFetch(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });

  if (res.status === 401) {
    throw new DriveAuthError();
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    try {
      const parsed = JSON.parse(errText) as {
        error?: {
          message?: string;
          status?: string;
          details?: Array<{ metadata?: { activationUrl?: string }; reason?: string }>;
        };
      };
      const apiMessage = parsed.error?.message || '';
      const activationDetail = parsed.error?.details?.find(
        (d) => d.reason === 'SERVICE_DISABLED' || d.metadata?.activationUrl,
      );
      const urlMatch = apiMessage.match(/https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s"']+/);
      const activationUrl = activationDetail?.metadata?.activationUrl || urlMatch?.[0] || null;

      if (res.status === 403 && (activationUrl || /has not been used in project|it is disabled/i.test(apiMessage))) {
        throw new DriveApiDisabledError(
          'Google Drive API is currently disabled on your Google Cloud project. Enable it once (free), wait ~30 seconds, and click Retry Drive Sync.',
          activationUrl,
        );
      }

      if (apiMessage) {
        throw new Error(`Google Drive error (${res.status}): ${apiMessage}`);
      }
    } catch (inner) {
      if (inner instanceof DriveApiDisabledError || inner instanceof Error) {
        if (inner instanceof DriveApiDisabledError || inner.message.startsWith('Google Drive error')) {
          throw inner;
        }
      }
    }
    throw new Error(`Google Drive error (${res.status}): ${errText.slice(0, 320) || res.statusText}`);
  }

  return res;
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function findOrCreateFolder(token: string, name: string, parentId?: string): Promise<string> {
  const escapedName = escapeDriveQueryValue(name);
  const parentClause = parentId ? ` and '${parentId}' in parents` : ` and 'root' in parents`;
  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapedName}' and trashed = false${parentClause}`;

  const listUrl = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5&orderBy=createdTime asc`;
  const listRes = await driveFetch(token, listUrl);
  const listData = (await listRes.json()) as { files?: Array<{ id: string; name: string }> };

  if (listData.files && listData.files.length > 0) {
    return listData.files[0].id;
  }

  const createRes = await driveFetch(token, `${DRIVE_API_BASE}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function ensureStudioFolders(token: string): Promise<DriveFolderIds> {
  const rootId = await findOrCreateFolder(token, STUDIO_ROOT_FOLDER_NAME);
  const [voicesId, outputsId, transcriptsId] = await Promise.all([
    findOrCreateFolder(token, VOICES_FOLDER_NAME, rootId),
    findOrCreateFolder(token, OUTPUTS_FOLDER_NAME, rootId),
    findOrCreateFolder(token, TRANSCRIPTS_FOLDER_NAME, rootId),
  ]);

  return { rootId, voicesId, outputsId, transcriptsId };
}

export async function getDriveStorageInfo(token: string): Promise<DriveStorageQuota | null> {
  try {
    const res = await driveFetch(token, `${DRIVE_API_BASE}/about?fields=storageQuota`);
    const data = (await res.json()) as {
      storageQuota?: { usage?: string; limit?: string };
    };
    if (!data.storageQuota) return null;
    return {
      usageBytes: Number(data.storageQuota.usage || 0),
      limitBytes: Number(data.storageQuota.limit || 0),
    };
  } catch (err) {
    if (err instanceof DriveAuthError) throw err;
    return null;
  }
}

interface RawDriveFile {
  id: string;
  name: string;
  mimeType?: string;
  size?: string;
  createdTime?: string;
  description?: string;
  webViewLink?: string;
  appProperties?: Record<string, string>;
}

async function listFolderFiles(token: string, folderId: string): Promise<RawDriveFile[]> {
  const q = `'${folderId}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`;
  const fields = 'files(id,name,mimeType,size,createdTime,description,webViewLink,appProperties)';
  const url = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(fields)}&orderBy=createdTime desc&pageSize=100`;
  const res = await driveFetch(token, url);
  const data = (await res.json()) as { files?: RawDriveFile[] };
  return data.files ?? [];
}

function buildMultipartUploadBody(
  metadata: Record<string, unknown>,
  contentBlob: Blob,
  mimeType: string,
): { body: Blob; boundary: string } {
  const boundary = `chatterbox_boundary_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const metaPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n`;
  const closing = `\r\n--${boundary}--`;
  return {
    body: new Blob([metaPart, contentBlob, closing]),
    boundary,
  };
}

function sanitizeFileSlug(value: string): string {
  const slug = value
    .trim()
    .replace(/[^a-zA-Z0-9_\- ]+/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 60);
  return slug || 'untitled';
}

export async function listVoices(token: string, voicesFolderId: string): Promise<VoiceProfile[]> {
  const files = await listFolderFiles(token, voicesFolderId);
  return files
    .filter((f) => !f.name.endsWith('.json'))
    .map((f) => {
      const props = f.appProperties || {};
      const fallbackName = f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
      return {
        id: f.id,
        name: props.voiceName || fallbackName,
        fileName: f.name,
        mimeType: f.mimeType || 'audio/wav',
        sizeBytes: Number(f.size || 0),
        notes: f.description || props.notes || '',
        sourceType: props.sourceType === 'mic' ? 'mic' : 'upload',
        durationSec: props.durationSec ? Number(props.durationSec) : undefined,
        createdTime: f.createdTime || new Date().toISOString(),
        webViewLink: f.webViewLink,
      };
    });
}

export async function uploadVoiceToDrive(
  token: string,
  voicesFolderId: string,
  audioBlob: Blob,
  options: {
    voiceName: string;
    notes: string;
    sourceType: 'upload' | 'mic';
    durationSec?: number;
    originalFileName?: string;
  },
): Promise<VoiceProfile> {
  const extFromName = options.originalFileName?.match(/\.([a-zA-Z0-9]+)$/)?.[1]?.toLowerCase();
  const mime = audioBlob.type || 'audio/webm';
  const ext =
    extFromName ||
    (mime.includes('wav')
      ? 'wav'
      : mime.includes('mpeg') || mime.includes('mp3')
        ? 'mp3'
        : mime.includes('mp4') || mime.includes('m4a')
          ? 'm4a'
          : mime.includes('ogg')
            ? 'ogg'
            : 'webm');

  const safeFileName = `${sanitizeFileSlug(options.voiceName)}.${ext}`;
  const metadata = {
    name: safeFileName,
    parents: [voicesFolderId],
    description: options.notes.trim(),
    appProperties: {
      voiceName: options.voiceName.trim().slice(0, 100),
      sourceType: options.sourceType,
      ...(options.durationSec ? { durationSec: String(Math.round(options.durationSec * 10) / 10) } : {}),
    },
  };

  const { body, boundary } = buildMultipartUploadBody(metadata, audioBlob, mime);
  const res = await driveFetch(
    token,
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,createdTime,description,webViewLink,appProperties`,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );

  const created = (await res.json()) as RawDriveFile;
  return {
    id: created.id,
    name: options.voiceName.trim(),
    fileName: created.name,
    mimeType: created.mimeType || mime,
    sizeBytes: Number(created.size || audioBlob.size),
    notes: created.description || options.notes.trim(),
    sourceType: options.sourceType,
    durationSec: options.durationSec,
    createdTime: created.createdTime || new Date().toISOString(),
    webViewLink: created.webViewLink,
  };
}

export async function updateVoiceDetailsInDrive(
  token: string,
  fileId: string,
  voiceName: string,
  notes: string,
): Promise<void> {
  await driveFetch(token, `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      description: notes.trim(),
      appProperties: {
        voiceName: voiceName.trim().slice(0, 100),
      },
    }),
  });
}

export async function listOutputs(token: string, outputsFolderId: string): Promise<GeneratedOutput[]> {
  const files = await listFolderFiles(token, outputsFolderId);
  return files.map((f) => {
    const props = f.appProperties || {};
    const mode =
      props.mode === 'vc' || props.mode === 'transcribe' || props.mode === 'tts'
        ? (props.mode as GenerationMode)
        : 'tts';
    return {
      id: f.id,
      name: props.outputTitle || f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' '),
      fileName: f.name,
      mimeType: f.mimeType || 'audio/wav',
      sizeBytes: Number(f.size || 0),
      mode,
      targetVoiceName: props.targetVoiceName || 'Cloned Voice',
      exaggeration: props.exaggeration ? Number(props.exaggeration) : undefined,
      cfgWeight: props.cfgWeight ? Number(props.cfgWeight) : undefined,
      temperature: props.temperature ? Number(props.temperature) : undefined,
      scriptPreview: f.description || undefined,
      transcriptFileId: props.transcriptFileId || undefined,
      createdTime: f.createdTime || new Date().toISOString(),
      webViewLink: f.webViewLink,
    };
  });
}

export async function uploadOutputToDrive(
  token: string,
  outputsFolderId: string,
  wavBlob: Blob,
  options: {
    outputTitle: string;
    mode: GenerationMode;
    targetVoiceName: string;
    exaggeration?: number;
    cfgWeight?: number;
    temperature?: number;
    scriptPreview?: string;
    transcriptFileId?: string;
  },
): Promise<GeneratedOutput> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `${sanitizeFileSlug(options.targetVoiceName)}_${options.mode}_${stamp}.wav`;

  const appProperties: Record<string, string> = {
    outputTitle: options.outputTitle.slice(0, 100),
    mode: options.mode,
    targetVoiceName: options.targetVoiceName.slice(0, 100),
  };
  if (options.exaggeration !== undefined) appProperties.exaggeration = String(options.exaggeration);
  if (options.cfgWeight !== undefined) appProperties.cfgWeight = String(options.cfgWeight);
  if (options.temperature !== undefined) appProperties.temperature = String(options.temperature);
  if (options.transcriptFileId) appProperties.transcriptFileId = options.transcriptFileId;

  const metadata = {
    name: fileName,
    parents: [outputsFolderId],
    description: options.scriptPreview?.slice(0, 500) || '',
    appProperties,
  };

  const { body, boundary } = buildMultipartUploadBody(metadata, wavBlob, 'audio/wav');
  const res = await driveFetch(
    token,
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,createdTime,description,webViewLink,appProperties`,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );

  const created = (await res.json()) as RawDriveFile;
  return {
    id: created.id,
    name: options.outputTitle,
    fileName: created.name,
    mimeType: created.mimeType || 'audio/wav',
    sizeBytes: Number(created.size || wavBlob.size),
    mode: options.mode,
    targetVoiceName: options.targetVoiceName,
    exaggeration: options.exaggeration,
    cfgWeight: options.cfgWeight,
    temperature: options.temperature,
    scriptPreview: options.scriptPreview,
    transcriptFileId: options.transcriptFileId,
    createdTime: created.createdTime || new Date().toISOString(),
    webViewLink: created.webViewLink,
  };
}

export async function listTranscripts(
  token: string,
  transcriptsFolderId: string,
): Promise<TranscriptRecord[]> {
  const files = await listFolderFiles(token, transcriptsFolderId);
  return files.map((f) => {
    const props = f.appProperties || {};
    const engine =
      props.engine === 'browser' || props.engine === 'handy' || props.engine === 'faster-whisper'
        ? props.engine
        : 'faster-whisper';
    return {
      id: f.id,
      title: props.title || f.name.replace(/\.txt$/i, '').replace(/_/g, ' '),
      fileName: f.name,
      sizeBytes: Number(f.size || 0),
      engine,
      language: props.language || undefined,
      durationSec: props.durationSec ? Number(props.durationSec) : undefined,
      mode:
        props.mode === 'vc' || props.mode === 'transcribe' || props.mode === 'tts'
          ? (props.mode as GenerationMode)
          : 'transcribe',
      createdTime: f.createdTime || new Date().toISOString(),
      webViewLink: f.webViewLink,
    };
  });
}

export async function uploadTranscriptToDrive(
  token: string,
  transcriptsFolderId: string,
  text: string,
  options: {
    title: string;
    engine: 'faster-whisper' | 'browser' | 'handy';
    language?: string;
    durationSec?: number;
    mode?: GenerationMode;
  },
): Promise<TranscriptRecord> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `${sanitizeFileSlug(options.title)}_${stamp}.txt`;

  const appProperties: Record<string, string> = {
    title: options.title.trim().slice(0, 100),
    engine: options.engine,
    mode: options.mode || 'transcribe',
  };
  if (options.language) appProperties.language = options.language.slice(0, 20);
  if (options.durationSec !== undefined) {
    appProperties.durationSec = String(Math.round(options.durationSec * 10) / 10);
  }

  const metadata = {
    name: fileName,
    parents: [transcriptsFolderId],
    description: `Voice transcript (${options.engine})`,
    appProperties,
  };

  const textBlob = new Blob([text], { type: 'text/plain; charset=UTF-8' });
  const { body, boundary } = buildMultipartUploadBody(metadata, textBlob, 'text/plain; charset=UTF-8');

  const res = await driveFetch(
    token,
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,size,createdTime,webViewLink,appProperties`,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );

  const created = (await res.json()) as RawDriveFile;
  return {
    id: created.id,
    title: options.title.trim(),
    fileName: created.name,
    sizeBytes: Number(created.size || textBlob.size),
    engine: options.engine,
    language: options.language,
    durationSec: options.durationSec,
    mode: options.mode || 'transcribe',
    createdTime: created.createdTime || new Date().toISOString(),
    webViewLink: created.webViewLink,
  };
}

export async function getTranscriptContent(token: string, fileId: string): Promise<string> {
  const res = await driveFetch(token, `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`);
  return res.text();
}

export async function downloadDriveFileBlob(token: string, fileId: string): Promise<Blob> {
  const res = await driveFetch(token, `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`);
  return res.blob();
}

export async function deleteDriveFile(token: string, fileId: string): Promise<void> {
  await driveFetch(token, `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[exp]}`;
}
