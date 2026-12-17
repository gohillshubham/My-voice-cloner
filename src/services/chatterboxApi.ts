import type { ColabHealthStatus } from '../types/studio';

export interface TranscribeResponse {
  text: string;
  language?: string;
  duration?: number;
  engine: 'faster-whisper';
}

interface JobStatusPayload {
  status: 'running' | 'done' | 'error';
  stage?: string;
  error?: string | null;
  elapsedSec?: number;
}

export function normalizeHttpsColabUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:') {
    throw new Error('Colab server URL must use HTTPS (e.g. https://example.trycloudflare.com).');
  }
  return `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(/\/+$/, '');
}

export function isHtmlPayload(res: Response, bodyText: string): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  return ct.includes('text/html') || /^\s*<!doctype\b|^\s*<html\b/i.test(bodyText);
}

export async function parseFriendlyError(res: Response, preReadText?: string): Promise<string> {
  const text = preReadText ?? (await res.text().catch(() => ''));
  try {
    const parsed = JSON.parse(text) as { error?: string; detail?: string };
    return parsed.error || parsed.detail || `Server responded with HTTP ${res.status}`;
  } catch {
    if (res.status === 524 || /error code 524|a timeout occurred/i.test(text)) {
      return 'Cloudflare Tunnel timed out at 100s (HTTP 524). Run the updated Colab script (async polling enabled) and confirm Colab is using T4 GPU.';
    }
    if (res.status === 502 && /cloudflare|bad gateway/i.test(text)) {
      return 'Cloudflare Tunnel is reachable, but the Colab FastAPI server on port 8000 is not responding. Check the Colab cell output logs.';
    }
    if (isHtmlPayload(res, text)) {
      return `Received an HTML page instead of JSON (HTTP ${res.status}). Confirm you pasted the https://*.trycloudflare.com URL from Colab and that the cell is still running.`;
    }
    return text.slice(0, 260) || `Server responded with HTTP ${res.status}`;
  }
}

export async function parseJsonWithFallback<T>(
  proxyRes: Response,
  directFallback: () => Promise<Response>,
): Promise<T> {
  const proxyText = await proxyRes.text().catch(() => '');
  const proxyReturnedHtml = isHtmlPayload(proxyRes, proxyText);

  if (proxyRes.ok && !proxyReturnedHtml) {
    try {
      return JSON.parse(proxyText) as T;
    } catch {
      // Fall through to direct fallback below
    }
  }

  if (proxyReturnedHtml || proxyRes.status === 404 || proxyRes.status === 405) {
    const directRes = await directFallback();
    const directText = await directRes.text().catch(() => '');
    if (!directRes.ok || isHtmlPayload(directRes, directText)) {
      throw new Error(await parseFriendlyError(directRes, directText));
    }
    try {
      return JSON.parse(directText) as T;
    } catch {
      throw new Error('Colab server returned invalid JSON. Ensure the Chatterbox FastAPI cell is still running.');
    }
  }

  throw new Error(await parseFriendlyError(proxyRes, proxyText));
}

export async function parseBlobWithFallback(
  proxyRes: Response,
  directFallback: () => Promise<Response>,
): Promise<Blob> {
  const proxyCt = (proxyRes.headers.get('content-type') || '').toLowerCase();
  const proxyLooksHtml = proxyCt.includes('text/html');

  if (proxyRes.ok && !proxyLooksHtml) {
    return proxyRes.blob();
  }

  if (proxyLooksHtml || proxyRes.status === 404 || proxyRes.status === 405) {
    const directRes = await directFallback();
    const directCt = (directRes.headers.get('content-type') || '').toLowerCase();
    if (!directRes.ok || directCt.includes('text/html')) {
      throw new Error(await parseFriendlyError(directRes));
    }
    return directRes.blob();
  }

  throw new Error(await parseFriendlyError(proxyRes));
}

async function pollJobUntilAudio(
  colabUrl: string,
  jobId: string,
  onProgress?: (stage: string, elapsedSec: number) => void,
): Promise<Blob> {
  const cleanUrl = normalizeHttpsColabUrl(colabUrl);
  const maxWaitMs = 12 * 60 * 1000;
  const startedAt = Date.now();

  while (Date.now() - startedAt < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 2200));

    const statusRes = await fetch('/api/chatterbox/job/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ colabUrl: cleanUrl, jobId }),
    });

    const status = await parseJsonWithFallback<JobStatusPayload>(statusRes, () =>
      fetch(`${cleanUrl}/jobs/${encodeURIComponent(jobId)}`, { method: 'GET' }),
    );

    if (status.status === 'error') {
      throw new Error(status.error || 'Colab audio synthesis job failed.');
    }

    if (status.status === 'done') {
      const resultRes = await fetch('/api/chatterbox/job/result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ colabUrl: cleanUrl, jobId }),
      });
      return parseBlobWithFallback(resultRes, () =>
        fetch(`${cleanUrl}/jobs/${encodeURIComponent(jobId)}/result`, { method: 'GET' }),
      );
    }

    onProgress?.(
      status.stage || 'Processing on Colab GPU…',
      status.elapsedSec ?? Math.round((Date.now() - startedAt) / 1000),
    );
  }

  throw new Error('Colab synthesis job exceeded 12 minutes. Check the Colab server logs.');
}

export async function checkColabHealth(colabUrl: string): Promise<ColabHealthStatus> {
  const cleanUrl = normalizeHttpsColabUrl(colabUrl);
  const res = await fetch('/api/chatterbox/health', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ colabUrl: cleanUrl }),
  });

  return parseJsonWithFallback<ColabHealthStatus>(res, () =>
    fetch(`${cleanUrl}/health`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    }),
  );
}

export async function transcribeWithColab(
  colabUrl: string,
  audioBlob: Blob,
  fileName: string,
  language?: string,
): Promise<TranscribeResponse> {
  const cleanUrl = normalizeHttpsColabUrl(colabUrl);
  const buildForm = (includeColabUrl: boolean) => {
    const form = new FormData();
    if (includeColabUrl) form.append('colabUrl', cleanUrl);
    form.append('audio', audioBlob, fileName || 'recording.webm');
    if (language?.trim()) {
      form.append('language', language.trim());
    }
    return form;
  };

  const res = await fetch('/api/chatterbox/transcribe', {
    method: 'POST',
    body: buildForm(true),
  });

  return parseJsonWithFallback<TranscribeResponse>(res, () =>
    fetch(`${cleanUrl}/transcribe`, {
      method: 'POST',
      body: buildForm(false),
    }),
  );
}

export async function synthesizeChatterboxTTS(params: {
  colabUrl: string;
  text: string;
  referenceBlob: Blob;
  referenceFileName: string;
  exaggeration: number;
  cfgWeight: number;
  temperature: number;
  onProgress?: (stage: string, elapsedSec: number) => void;
}): Promise<Blob> {
  const cleanUrl = normalizeHttpsColabUrl(params.colabUrl);
  const buildForm = (includeColabUrl: boolean) => {
    const form = new FormData();
    if (includeColabUrl) form.append('colabUrl', cleanUrl);
    form.append('text', params.text);
    form.append('exaggeration', String(params.exaggeration));
    form.append('cfg_weight', String(params.cfgWeight));
    form.append('temperature', String(params.temperature));
    form.append('reference_audio', params.referenceBlob, params.referenceFileName || 'reference.wav');
    return form;
  };

  const startRes = await fetch('/api/chatterbox/tts/start', {
    method: 'POST',
    body: buildForm(true),
  });

  const startText = await startRes.text().catch(() => '');
  const startReturnedHtml = isHtmlPayload(startRes, startText);

  if (startRes.ok && !startReturnedHtml) {
    const { jobId } = JSON.parse(startText) as { jobId: string };
    return pollJobUntilAudio(cleanUrl, jobId, params.onProgress);
  }

  if (startReturnedHtml) {
    const directStart = await fetch(`${cleanUrl}/tts/start`, {
      method: 'POST',
      body: buildForm(false),
    });
    if (directStart.ok) {
      const directText = await directStart.text();
      if (!isHtmlPayload(directStart, directText)) {
        const { jobId } = JSON.parse(directText) as { jobId: string };
        return pollJobUntilAudio(cleanUrl, jobId, params.onProgress);
      }
    }
    if (directStart.status === 404) {
      const directLegacy = await fetch(`${cleanUrl}/tts`, {
        method: 'POST',
        body: buildForm(false),
      });
      if (!directLegacy.ok) throw new Error(await parseFriendlyError(directLegacy));
      return directLegacy.blob();
    }
    throw new Error(await parseFriendlyError(directStart));
  }

  if (startRes.status === 404) {
    const legacyRes = await fetch('/api/chatterbox/tts', {
      method: 'POST',
      body: buildForm(true),
    });
    return parseBlobWithFallback(legacyRes, () =>
      fetch(`${cleanUrl}/tts`, {
        method: 'POST',
        body: buildForm(false),
      }),
    );
  }

  throw new Error(await parseFriendlyError(startRes, startText));
}

export async function convertChatterboxVoice(params: {
  colabUrl: string;
  sourceBlob: Blob;
  sourceFileName: string;
  targetVoiceBlob: Blob;
  targetVoiceFileName: string;
  onProgress?: (stage: string, elapsedSec: number) => void;
}): Promise<Blob> {
  const cleanUrl = normalizeHttpsColabUrl(params.colabUrl);
  const buildForm = (includeColabUrl: boolean) => {
    const form = new FormData();
    if (includeColabUrl) form.append('colabUrl', cleanUrl);
    form.append('source_audio', params.sourceBlob, params.sourceFileName || 'source.webm');
    form.append('target_voice', params.targetVoiceBlob, params.targetVoiceFileName || 'target.wav');
    return form;
  };

  const startRes = await fetch('/api/chatterbox/vc/start', {
    method: 'POST',
    body: buildForm(true),
  });

  const startText = await startRes.text().catch(() => '');
  const startReturnedHtml = isHtmlPayload(startRes, startText);

  if (startRes.ok && !startReturnedHtml) {
    const { jobId } = JSON.parse(startText) as { jobId: string };
    return pollJobUntilAudio(cleanUrl, jobId, params.onProgress);
  }

  if (startReturnedHtml) {
    const directStart = await fetch(`${cleanUrl}/vc/start`, {
      method: 'POST',
      body: buildForm(false),
    });
    if (directStart.ok) {
      const directText = await directStart.text();
      if (!isHtmlPayload(directStart, directText)) {
        const { jobId } = JSON.parse(directText) as { jobId: string };
        return pollJobUntilAudio(cleanUrl, jobId, params.onProgress);
      }
    }
    if (directStart.status === 404) {
      const directLegacy = await fetch(`${cleanUrl}/vc`, {
        method: 'POST',
        body: buildForm(false),
      });
      if (!directLegacy.ok) throw new Error(await parseFriendlyError(directLegacy));
      return directLegacy.blob();
    }
    throw new Error(await parseFriendlyError(directStart));
  }

  if (startRes.status === 404) {
    const legacyRes = await fetch('/api/chatterbox/vc', {
      method: 'POST',
      body: buildForm(true),
    });
    return parseBlobWithFallback(legacyRes, () =>
      fetch(`${cleanUrl}/vc`, {
        method: 'POST',
        body: buildForm(false),
      }),
    );
  }

  throw new Error(await parseFriendlyError(startRes, startText));
}
