import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const app = express();

app.use(express.json({ limit: '10mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB audio upload cap
  },
});

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^\[?::1\]?$/,
  /^metadata\.google\.internal$/i,
  /\.internal$/i,
  /\.local$/i,
];

function validateColabBaseUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'Missing Colab server URL. Paste your active Cloudflare Tunnel URL first.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw.trim().replace(/\/+$/, ''));
  } catch {
    return { ok: false, error: 'Invalid Colab URL format. Expected https://<subdomain>.trycloudflare.com' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Colab server URL must use HTTPS (e.g. https://example.trycloudflare.com).' };
  }

  if (PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(parsed.hostname))) {
    return { ok: false, error: 'Private or internal network addresses are not permitted.' };
  }

  const normalized = `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(/\/+$/, '');
  return { ok: true, url: normalized };
}

async function fetchWithTimeout(input: string, init: RequestInit, timeoutMs: number): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function toFriendlyProxyError(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError') {
      return 'Request to Colab GPU server timed out. Verify your Colab cell is still running.';
    }
    return `Could not reach Colab GPU server: ${err.message}`;
  }
  return 'Could not reach Colab GPU server.';
}

function formatUpstreamError(status: number, body: string, label: string): string {
  if (status === 524 || /error code 524|a timeout occurred/i.test(body)) {
    return 'Cloudflare Tunnel timed out at 100 seconds (HTTP 524). Download and run the updated .ipynb notebook from Colab Setup (it uses async polling so Cloudflare never times out), and verify Colab Runtime is set to T4 GPU rather than CPU.';
  }
  if (status === 502 && /cloudflare|bad gateway/i.test(body)) {
    return 'Cloudflare Tunnel is reachable, but the local Colab FastAPI server on port 8000 stopped or is still starting. Check Cell 4 [server] logs in Colab.';
  }
  const stripped = /<!doctype html|<html/i.test(body)
    ? `Upstream HTTP ${status} error page`
    : body.slice(0, 300);
  return `${label} (${status}): ${stripped}`;
}

function parseUpstreamJson<T>(raw: string, context: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    if (/<!doctype|<html/i.test(raw)) {
      throw new Error(
        `${context}: Colab URL returned an HTML webpage instead of JSON. Make sure you pasted the https://*.trycloudflare.com tunnel URL printed by Colab (not a colab.research.google.com link) and that the server cell is still running.`,
      );
    }
    throw new Error(`${context}: Colab server returned invalid JSON.`);
  }
}

app.post('/api/chatterbox/health', async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }

  try {
    const upstream = await fetchWithTimeout(
      `${validated.url}/health`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
      },
      15_000,
    );

    const text = await upstream.text();
    if (!upstream.ok) {
      if (upstream.status === 502 && /cloudflare|bad gateway/i.test(text)) {
        res.status(502).json({
          error:
            'Cloudflare Tunnel is reachable, but the local Colab FastAPI server on port 8000 is still downloading weights or stopped. Check Cell 4 [server] logs in Colab—or download and run the updated .ipynb notebook from Colab Setup (it starts port 8000 immediately).',
        });
        return;
      }
      res.status(upstream.status).json({
        error: `Colab server responded with HTTP ${upstream.status}${text ? `: ${text.slice(0, 200)}` : ''}`,
      });
      return;
    }

    try {
      const data = JSON.parse(text);
      res.json(data);
    } catch {
      res.status(502).json({
        error: 'Colab endpoint did not return JSON health status. Ensure the Chatterbox FastAPI cell is running.',
      });
    }
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

app.post('/api/chatterbox/transcribe', upload.single('audio'), async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }

  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Audio clip is required for Faster-Whisper transcription.' });
    return;
  }

  try {
    const form = new FormData();
    const audioBlob = new Blob([new Uint8Array(file.buffer)], {
      type: file.mimetype || 'audio/webm',
    });
    form.append('audio', audioBlob, file.originalname || 'recording.webm');
    if (typeof req.body?.language === 'string' && req.body.language.trim()) {
      form.append('language', req.body.language.trim());
    }

    const upstream = await fetchWithTimeout(
      `${validated.url}/transcribe`,
      {
        method: 'POST',
        body: form,
      },
      180_000,
    );

    const text = await upstream.text();
    if (!upstream.ok) {
      res.status(upstream.status).json({
        error: `Colab transcription error (${upstream.status}): ${text.slice(0, 300)}`,
      });
      return;
    }

    const data = parseUpstreamJson(text, 'Transcription');
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

app.post('/api/chatterbox/tts', upload.single('reference_audio'), async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }

  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) {
    res.status(400).json({ error: 'Text script is required for voice synthesis.' });
    return;
  }

  const refFile = req.file;
  if (!refFile) {
    res.status(400).json({ error: 'A reference voice audio file is required to clone the voice.' });
    return;
  }

  try {
    const form = new FormData();
    form.append('text', text);
    form.append('exaggeration', String(req.body?.exaggeration ?? '0.5'));
    form.append('cfg_weight', String(req.body?.cfg_weight ?? '0.5'));
    form.append('temperature', String(req.body?.temperature ?? '0.8'));
    form.append(
      'reference_audio',
      new Blob([new Uint8Array(refFile.buffer)], { type: refFile.mimetype || 'audio/wav' }),
      refFile.originalname || 'reference.wav',
    );

    const upstream = await fetchWithTimeout(
      `${validated.url}/tts`,
      {
        method: 'POST',
        body: form,
      },
      300_000,
    );

    if (!upstream.ok) {
      const errBody = await upstream.text();
      res.status(upstream.status).json({
        error: formatUpstreamError(upstream.status, errBody, 'Chatterbox TTS error'),
      });
      return;
    }

    const wavArrayBuffer = await upstream.arrayBuffer();
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/wav');
    res.setHeader('Cache-Control', 'no-store');
    res.send(Buffer.from(wavArrayBuffer));
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

app.post(
  '/api/chatterbox/vc',
  upload.fields([
    { name: 'source_audio', maxCount: 1 },
    { name: 'target_voice', maxCount: 1 },
  ]),
  async (req: Request, res: Response) => {
    const validated = validateColabBaseUrl(req.body?.colabUrl);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const sourceFile = files?.source_audio?.[0];
    const targetFile = files?.target_voice?.[0];

    if (!sourceFile || !targetFile) {
      res.status(400).json({ error: 'Both source speech audio and target reference voice are required.' });
      return;
    }

    try {
      const form = new FormData();
      form.append(
        'source_audio',
        new Blob([new Uint8Array(sourceFile.buffer)], { type: sourceFile.mimetype || 'audio/webm' }),
        sourceFile.originalname || 'source.webm',
      );
      form.append(
        'target_voice',
        new Blob([new Uint8Array(targetFile.buffer)], { type: targetFile.mimetype || 'audio/wav' }),
        targetFile.originalname || 'target.wav',
      );

      const upstream = await fetchWithTimeout(
        `${validated.url}/vc`,
        {
          method: 'POST',
          body: form,
        },
        300_000,
      );

      if (!upstream.ok) {
        const errBody = await upstream.text();
        res.status(upstream.status).json({
          error: formatUpstreamError(upstream.status, errBody, 'Chatterbox Voice Conversion error'),
        });
        return;
      }

      const wavArrayBuffer = await upstream.arrayBuffer();
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/wav');
      res.setHeader('Cache-Control', 'no-store');
      res.send(Buffer.from(wavArrayBuffer));
    } catch (err) {
      res.status(502).json({ error: toFriendlyProxyError(err) });
    }
  },
);

app.post('/api/chatterbox/tts/start', upload.single('reference_audio'), async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const refFile = req.file;
  if (!text || !refFile) {
    res.status(400).json({ error: 'Text and reference voice audio are required.' });
    return;
  }

  try {
    const form = new FormData();
    form.append('text', text);
    form.append('exaggeration', String(req.body?.exaggeration ?? '0.5'));
    form.append('cfg_weight', String(req.body?.cfg_weight ?? '0.5'));
    form.append('temperature', String(req.body?.temperature ?? '0.8'));
    form.append(
      'reference_audio',
      new Blob([new Uint8Array(refFile.buffer)], { type: refFile.mimetype || 'audio/wav' }),
      refFile.originalname || 'reference.wav',
    );

    const upstream = await fetchWithTimeout(`${validated.url}/tts/start`, { method: 'POST', body: form }, 30_000);
    const body = await upstream.text();
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: formatUpstreamError(upstream.status, body, 'Chatterbox TTS start error') });
      return;
    }
    res.json(parseUpstreamJson(body, 'TTS start'));
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

app.post(
  '/api/chatterbox/vc/start',
  upload.fields([
    { name: 'source_audio', maxCount: 1 },
    { name: 'target_voice', maxCount: 1 },
  ]),
  async (req: Request, res: Response) => {
    const validated = validateColabBaseUrl(req.body?.colabUrl);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const sourceFile = files?.source_audio?.[0];
    const targetFile = files?.target_voice?.[0];
    if (!sourceFile || !targetFile) {
      res.status(400).json({ error: 'Both source speech audio and target reference voice are required.' });
      return;
    }

    try {
      const form = new FormData();
      form.append(
        'source_audio',
        new Blob([new Uint8Array(sourceFile.buffer)], { type: sourceFile.mimetype || 'audio/webm' }),
        sourceFile.originalname || 'source.webm',
      );
      form.append(
        'target_voice',
        new Blob([new Uint8Array(targetFile.buffer)], { type: targetFile.mimetype || 'audio/wav' }),
        targetFile.originalname || 'target.wav',
      );

      const upstream = await fetchWithTimeout(`${validated.url}/vc/start`, { method: 'POST', body: form }, 30_000);
      const body = await upstream.text();
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: formatUpstreamError(upstream.status, body, 'Chatterbox VC start error') });
        return;
      }
      res.json(parseUpstreamJson(body, 'VC start'));
    } catch (err) {
      res.status(502).json({ error: toFriendlyProxyError(err) });
    }
  },
);

app.post('/api/chatterbox/job/status', async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }
  const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId.replace(/[^a-zA-Z0-9_-]/g, '') : '';
  if (!jobId) {
    res.status(400).json({ error: 'Job ID is required.' });
    return;
  }

  try {
    const upstream = await fetchWithTimeout(`${validated.url}/jobs/${encodeURIComponent(jobId)}`, { method: 'GET' }, 15_000);
    const body = await upstream.text();
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: formatUpstreamError(upstream.status, body, 'Job status error') });
      return;
    }
    res.json(parseUpstreamJson(body, 'Job status'));
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

app.post('/api/chatterbox/job/result', async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }
  const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId.replace(/[^a-zA-Z0-9_-]/g, '') : '';
  if (!jobId) {
    res.status(400).json({ error: 'Job ID is required.' });
    return;
  }

  try {
    const upstream = await fetchWithTimeout(
      `${validated.url}/jobs/${encodeURIComponent(jobId)}/result`,
      { method: 'GET' },
      60_000,
    );
    if (!upstream.ok) {
      const body = await upstream.text();
      res.status(upstream.status).json({ error: formatUpstreamError(upstream.status, body, 'Job result error') });
      return;
    }
    const buf = await upstream.arrayBuffer();
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/wav');
    res.setHeader('Cache-Control', 'no-store');
    res.send(Buffer.from(buf));
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

const ALLOWED_DRIVE_FOLDERS = new Set(['Voices', 'Outputs', 'Transcripts']);

app.post('/api/chatterbox/drive/list', async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }

  try {
    const [storageRes, voicesRes, outputsRes, transcriptsRes] = await Promise.all([
      fetchWithTimeout(`${validated.url}/drive/storage`, { method: 'GET' }, 15_000),
      fetchWithTimeout(`${validated.url}/drive/voices`, { method: 'GET' }, 15_000),
      fetchWithTimeout(`${validated.url}/drive/outputs`, { method: 'GET' }, 15_000),
      fetchWithTimeout(`${validated.url}/drive/transcripts`, { method: 'GET' }, 15_000),
    ]);

    if (!voicesRes.ok || !outputsRes.ok || !transcriptsRes.ok) {
      res.status(502).json({
        error:
          'Your running Colab notebook is missing the latest Drive storage endpoints. Download and run the updated .ipynb notebook from Colab Setup.',
      });
      return;
    }

    const [storageText, voicesText, outputsText, transcriptsText] = await Promise.all([
      storageRes.ok ? storageRes.text() : Promise.resolve(''),
      voicesRes.text(),
      outputsRes.text(),
      transcriptsRes.text(),
    ]);

    const storage = storageText ? parseUpstreamJson(storageText, 'Drive storage') : null;
    const voices = parseUpstreamJson(voicesText, 'Drive voices');
    const outputs = parseUpstreamJson(outputsText, 'Drive outputs');
    const transcripts = parseUpstreamJson(transcriptsText, 'Drive transcripts');

    res.json({ storage, voices, outputs, transcripts });
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

app.post('/api/chatterbox/drive/voices', upload.single('audio'), async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Voice audio file is required.' });
    return;
  }

  try {
    const form = new FormData();
    form.append('audio', new Blob([new Uint8Array(file.buffer)], { type: file.mimetype || 'audio/webm' }), file.originalname || 'voice.webm');
    form.append('voiceName', String(req.body?.voiceName || 'Voice'));
    form.append('notes', String(req.body?.notes || ''));
    form.append('sourceType', String(req.body?.sourceType || 'upload'));
    if (req.body?.durationSec !== undefined) form.append('durationSec', String(req.body.durationSec));

    const upstream = await fetchWithTimeout(`${validated.url}/drive/voices`, { method: 'POST', body: form }, 60_000);
    const text = await upstream.text();
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: text.slice(0, 300) });
      return;
    }
    res.json(parseUpstreamJson(text, 'Save Drive voice'));
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

app.post('/api/chatterbox/drive/voices/update', async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }
  const fileName = typeof req.body?.fileName === 'string' ? path.basename(req.body.fileName) : '';
  if (!fileName) {
    res.status(400).json({ error: 'Voice file name is required.' });
    return;
  }

  try {
    const form = new FormData();
    form.append('voiceName', String(req.body?.voiceName || ''));
    form.append('notes', String(req.body?.notes || ''));
    const upstream = await fetchWithTimeout(
      `${validated.url}/drive/voices/${encodeURIComponent(fileName)}`,
      { method: 'PATCH', body: form },
      30_000,
    );
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: (await upstream.text()).slice(0, 300) });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

app.post('/api/chatterbox/drive/outputs', upload.single('audio'), async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Output audio file is required.' });
    return;
  }

  try {
    const form = new FormData();
    form.append('audio', new Blob([new Uint8Array(file.buffer)], { type: 'audio/wav' }), file.originalname || 'output.wav');
    form.append('outputTitle', String(req.body?.outputTitle || 'Generated Audio'));
    form.append('mode', String(req.body?.mode || 'tts'));
    form.append('targetVoiceName', String(req.body?.targetVoiceName || 'Cloned Voice'));
    if (req.body?.exaggeration !== undefined) form.append('exaggeration', String(req.body.exaggeration));
    if (req.body?.cfgWeight !== undefined) form.append('cfgWeight', String(req.body.cfgWeight));
    if (req.body?.temperature !== undefined) form.append('temperature', String(req.body.temperature));
    if (req.body?.transcriptFileId) form.append('transcriptFileId', String(req.body.transcriptFileId));

    const upstream = await fetchWithTimeout(`${validated.url}/drive/outputs`, { method: 'POST', body: form }, 60_000);
    const text = await upstream.text();
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: text.slice(0, 300) });
      return;
    }
    res.json(parseUpstreamJson(text, 'Save Drive output'));
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

app.post('/api/chatterbox/drive/transcripts', async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }

  try {
    const form = new FormData();
    form.append('text', String(req.body?.text || ''));
    form.append('title', String(req.body?.title || 'Transcript'));
    form.append('engine', String(req.body?.engine || 'faster-whisper'));
    form.append('language', String(req.body?.language || ''));
    form.append('durationSec', req.body?.durationSec ? String(req.body.durationSec) : '');
    form.append('mode', String(req.body?.mode || 'transcribe'));

    const upstream = await fetchWithTimeout(`${validated.url}/drive/transcripts`, { method: 'POST', body: form }, 30_000);
    const text = await upstream.text();
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: text.slice(0, 300) });
      return;
    }
    res.json(parseUpstreamJson(text, 'Save Drive transcript'));
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

app.post('/api/chatterbox/drive/file', async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }
  const folder = typeof req.body?.folder === 'string' ? req.body.folder : '';
  const fileName = typeof req.body?.fileName === 'string' ? path.basename(req.body.fileName) : '';
  if (!ALLOWED_DRIVE_FOLDERS.has(folder) || !fileName) {
    res.status(400).json({ error: 'Valid folder and file name are required.' });
    return;
  }

  try {
    const upstream = await fetchWithTimeout(
      `${validated.url}/drive/file/${encodeURIComponent(folder)}/${encodeURIComponent(fileName)}`,
      { method: 'GET' },
      60_000,
    );
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: (await upstream.text()).slice(0, 300) });
      return;
    }
    const buf = await upstream.arrayBuffer();
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.send(Buffer.from(buf));
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

app.post('/api/chatterbox/drive/delete', async (req: Request, res: Response) => {
  const validated = validateColabBaseUrl(req.body?.colabUrl);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }
  const folder = typeof req.body?.folder === 'string' ? req.body.folder : '';
  const fileName = typeof req.body?.fileName === 'string' ? path.basename(req.body.fileName) : '';
  if (!ALLOWED_DRIVE_FOLDERS.has(folder) || !fileName) {
    res.status(400).json({ error: 'Valid folder and file name are required.' });
    return;
  }

  try {
    const upstream = await fetchWithTimeout(
      `${validated.url}/drive/file/${encodeURIComponent(folder)}/${encodeURIComponent(fileName)}`,
      { method: 'DELETE' },
      30_000,
    );
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: (await upstream.text()).slice(0, 300) });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: toFriendlyProxyError(err) });
  }
});

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API route not found.' });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Chatterbox Voice Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
