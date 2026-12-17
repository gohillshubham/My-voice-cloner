# Chatterbox Voice Studio — Complete AI Context & Engineering Skill (`skills.md`)

This document gives any AI coding agent or engineer **100% of the context** required to understand, maintain, debug, or extend **Chatterbox Voice Studio** from zero.

---

## 1. Product Mission & Non-Negotiable Constraints

**Chatterbox Voice Studio** is a dark pro-audio voice cloning workstation that combines:
- **Zero-shot voice cloning** (`ChatterboxTTS`) and **voice-to-voice conversion** (`ChatterboxVC`) from open-source [`resemble-ai/chatterbox`](https://github.com/resemble-ai/chatterbox).
- **100% free open-source speech-to-text** via [`SYSTRAN/faster-whisper`](https://github.com/SYSTRAN/faster-whisper) running on the same free Google Colab T4 GPU (plus free browser `SpeechRecognition` live dictation and paste compatibility with [`cjpais/Handy`](https://github.com/cjpais/Handy) desktop dictation).
- **5 TB Google Drive storage** organized under `My Drive / Chatterbox Studio/`.

### Hard Invariants (NEVER Violate)
1. **Zero Paid API / Zero GCP Billing**: Do **not** add paid Gemini, OpenAI, or ElevenLabs API calls, and do **not** require Google Cloud billing to use Google Drive. Primary storage mode is **Free Colab-Mounted Drive** (`drive.mount("/content/drive")`), with optional Google OAuth Drive API Sign-In as a secondary path.
2. **Strict Transcript Privacy & Placement**: Every saved transcript (`.txt` in `Chatterbox Studio/Transcripts/`) must appear **exclusively** inside the top header's **Voice Transcribe** dropdown (`src/components/VoiceTranscribeDropdown.tsx`). Never display transcript archives on the main canvas or outputs list.
3. **Explicit Confirmation for Destructive/Mutating Drive Actions**: Every delete or metadata overwrite must pass through `src/components/ConfirmDialog.tsx` displaying the affected file name(s).
4. **No Fake/Mock Data**: Never fabricate audio outputs, fake waveforms, or placeholder Drive entries.
5. **In-Memory OAuth Token Only**: In `src/services/firebaseAuth.ts`, Google OAuth access tokens must stay strictly in memory—never written to `localStorage` or `sessionStorage`.
6. **App Identity**: `metadata.json` is permanently named `"Chatterbox Voice Studio"` with `"requestFramePermissions": ["microphone"]`. Never rename it.

---

## 2. System Architecture

```text
Browser (React 19 + Vite 8 + Tailwind CSS v4)
  ├── Left Studio Rail: Studio Console | Voice Library | Outputs | Colab Setup
  ├── Top Header Bar: Breadcrumb · [Voice Transcribe Dropdown (exclusive)] · Storage Mode
  └── Services:
        ├── chatterboxApi.ts  ──▶ POST /api/chatterbox/* (with automatic direct-HTTPS CORS fallback)
        ├── colabDrive.ts     ──▶ POST /api/chatterbox/drive/* (with automatic direct-HTTPS CORS fallback)
        ├── colabNotebook.ts  ──▶ Generates .ipynb (4 cells) + gzip+base64 All-in-One Colab cell
        ├── firebaseAuth.ts   ──▶ Optional Google Sign-In (in-memory OAuth token)
        └── googleDrive.ts    ──▶ Optional direct Google Drive REST v3 client
                │
                ▼
Express 4 Server (`server.ts`, Port 3000, mounts `vite.middlewares` in dev)
  ├── Strict HTTPS + Anti-SSRF URL validation (`validateColabBaseUrl`)
  ├── Async Job Proxy: /api/chatterbox/{tts/start, vc/start, job/status, job/result}
  ├── Sync/Legacy Proxy: /api/chatterbox/{health, transcribe, tts, vc}
  ├── Colab-Mounted Drive Proxy: /api/chatterbox/drive/{list, voices, voices/update, outputs, transcripts, file, delete}
  └── Catch-all `/api` JSON 404 guard before Vite SPA fallback
                │
                ▼ HTTPS via free Cloudflare Tunnel (`https://*.trycloudflare.com`)
Google Colab T4 GPU Runtime (`/content/chatterbox_server.py`, FastAPI + Uvicorn on 127.0.0.1:8000)
  ├── CORSMiddleware(allow_origins=["*"]) — enables direct browser fallback if Express proxy is unavailable
  ├── Background warmup thread (FastAPI binds port 8000 immediately; Whisper + ChatterboxTTS warm async)
  ├── Async job queue (`jobs` dict + `threading.Lock`) — bypasses Cloudflare's 100s HTTP 524 timeout
  ├── Native Drive Storage: `/content/drive/MyDrive/Chatterbox Studio/{Voices,Outputs,Transcripts,Cache,Repo}`
  └── Sidecar JSON metadata (`<filename>.meta.json`) stored beside each Drive audio/text file
```

---

## 3. Repository File Map

| Path | Responsibility |
| :--- | :--- |
| `server.ts` | Express 4 + Vite middleware server on port `3000`, SSRF-safe proxy to Colab tunnel, friendly 502/524/HTML error parsing, `/api` 404 guard |
| `index.html` | App title, OG meta tags, Google Fonts (`Plus Jakarta Sans`, `DM Sans`, `JetBrains Mono`) |
| `src/index.css` | Tailwind v4 `@theme` dark studio tokens, custom `.studio-fader` hardware thumb, `.gsi-material-button` |
| `src/main.tsx` | React 19 entry point |
| `src/App.tsx` | App shell, dual storage mode orchestration (`colab-drive` vs `oauth-drive`), navigation, Drive refresh, confirm modal wiring |
| `src/types/studio.ts` | Shared TypeScript interfaces (`VoiceProfile`, `GeneratedOutput`, `TranscriptRecord`, `ColabHealthStatus`, `StorageMode`, `GenerationMode`, etc.) |
| `src/services/colabNotebook.ts` | Generates `chatterbox_server.py`, 4-cell downloadable `.ipynb`, and gzip+base64 compressed All-in-One Colab cell (`buildAllInOneColabCellAsync`) |
| `src/services/chatterboxApi.ts` | Health check, Faster-Whisper transcription, async job polling (`2.2s` interval, 12m cap) with legacy sync fallback + automatic direct HTTPS CORS fallback on HTML responses |
| `src/services/colabDrive.ts` | Zero-billing Drive CRUD over Colab-mounted Drive (`/drive/*`) + direct HTTPS CORS fallback |
| `src/services/firebaseAuth.ts` | Firebase GoogleAuthProvider sign-in with `https://www.googleapis.com/auth/drive` scope and in-memory access token cache |
| `src/services/googleDrive.ts` | Direct Google Drive v3 REST client with `DriveAuthError` (401) and `DriveApiDisabledError` (403) handling |
| `src/components/SignedOutLanding.tsx` | Entry screen with primary **"Use Free Colab-Mounted Drive"** CTA and optional **"Sign in with Google"** button, using generated studio backdrop image |
| `src/components/StudioConsoleView.tsx` | Main two-column workstation: Target Reference Voice selector/recorder + 3-mode Synthesis/Conversion Deck + redesigned **Chatterbox Expression Controls** (presets + sweet-spot faders) |
| `src/components/AudioRecorderBar.tsx` | `MediaRecorder` + Web Audio `AnalyserNode` real-time HTML5 Canvas waveform visualizer + audio file uploader |
| `src/components/VoiceTranscribeDropdown.tsx` | Exclusive header dropdown archive for `Chatterbox Studio/Transcripts/` (search, preview, load into script, download `.txt`, delete) |
| `src/components/VoiceLibraryView.tsx` | Manage saved reference voices in `Voices/` (preview, edit name/notes, clone now, delete) |
| `src/components/OutputsView.tsx` | Browse, play, download `.wav`, and delete generated outputs in `Outputs/` |
| `src/components/ColabSetupView.tsx` | Live Cloudflare Tunnel URL connection, GPU/CUDA diagnostic banner (`nvidiaGpuDetected`), `.ipynb` download, and iframe-safe All-in-One Script copy |
| `src/components/ConfirmDialog.tsx` | Accessible confirmation dialog guarding all Drive delete/update mutations |
| `src/assets/images/studio_console_backdrop_1797481816777.jpg` | Dark analog studio console backdrop asset |
| `artifacts/implementation_plan.md` | Approved initial product & architecture plan artifact |
| `DEPENDENCIES_AND_SETUP.md` | Full dependency reference and automated cross-platform install commands |

---

## 4. Visual Design System

Dark pro-audio mastering console aesthetic (60-30-10 discipline, zero pill clutter, zero AI slop):
- **Canvas Background**: `#0E0F12` (60%)
- **Console Surface / Elevated**: `#16181D` / `#1D2028` with 1px hairline borders `#262A33` / `#343946` (30%)
- **Primary Accent (VU Amber)**: `#F59E0B` / hover `#D97706` (10%)
- **Typography**: `Plus Jakarta Sans` (headings/nav), `DM Sans` (body/controls), `JetBrains Mono` with `tabular-nums` (fader values, durations, sample rates, URLs)
- **Status Colors**: `#22C55E` (Connected/Ready), `#D97706` (Standby/Warning), `#DC2626` (Recording/Error)

---

## 5. Chatterbox Expression Controls — Optimal Parameter Guide

Built into `StudioConsoleView.tsx` as one-click studio presets and safe artifact-free ranges:

| Preset | Exaggeration (`0.25–1.50`) | CFG Weight (`0.20–1.00`) | Temperature (`0.40–1.20`) | Best For |
| :--- | :---: | :---: | :---: | :--- |
| **Balanced** *(Default)* | `0.50` | `0.50` | `0.80` | General-purpose cloning & natural delivery |
| **Calm Narration** | `0.35` | `0.35` | `0.70` | Explainers, audiobooks, deliberate cadence |
| **Expressive** | `0.75` | `0.35` | `0.85` | Energetic speech (lower CFG prevents rushing) |
| **Dramatic** | `1.00` | `0.30` | `0.90` | Theatrical emphasis (avoid `>1.25` Exaggeration or `>1.0` Temp) |

---

## 6. Hard-Won Production Fixes & Gotchas (Do Not Regress!)

These real-world issues were encountered and fixed during live testing on Google Colab (including Colab Python 3.13 + Cloudflare Tunnel):

1. **Google Cloud Drive API 403 / Billing Prompt**:
   - Enabling `drive.googleapis.com` in GCP Console can prompt for billing setup.
   - *Solution*: Zero-billing `colab-drive` mode reads/writes `/content/drive/MyDrive/Chatterbox Studio/*` via FastAPI endpoints on Colab.
2. **Cloudflare HTTP 502 Bad Gateway on Startup**:
   - Blocking `uvicorn.run()` on model downloads caused Cloudflare Tunnel to return 502.
   - *Solution*: Bind FastAPI immediately on `127.0.0.1:8000`, warm `Faster-Whisper` and `ChatterboxTTS` in a background daemon thread, and poll `http://127.0.0.1:8000/health` in Colab before starting `cloudflared`.
3. **Cloudflare HTTP 524 Timeout (100-second ceiling)**:
   - Synchronous `/tts` and `/vc` requests exceeding 100s fail with Cloudflare 524 HTML pages.
   - *Solution*: Async job queue (`POST /tts/start`, `POST /vc/start`, `GET /jobs/{id}`, `GET /jobs/{id}/result`) polled every `2.2s` by `chatterboxApi.ts`.
4. **`operator torchvision::nms does not exist`**:
   - Mismatched `torchvision` causes `transformers.models.llama.modeling_llama` import failure.
   - *Solution*: Set `TRANSFORMERS_NO_TORCHVISION=1` and explicitly `pip uninstall -y torchvision`.
5. **Preserving Colab CUDA PyTorch Without Breaking `pip`**:
   - **Never** write Colab's local `torch==2.x.x+cu124` into `-c constraints.txt` against bare PyPI (PyPI lacks `+cu124` wheels and crashes pip).
   - *Solution*: Install `chatterbox`, `s3tokenizer`, and `resemble-perth` with `--no-deps`, install remaining deps with `--upgrade-strategy only-if-needed`, guard `nvidia-smi` with `shutil.which("nvidia-smi")` (avoids `FileNotFoundError` on CPU-only Colab VMs), and auto-restore CUDA PyTorch via `--index-url https://download.pytorch.org/whl/cu124` only if `has_gpu and not cuda_ok`.
6. **All-in-One Colab Script Truncation (`_IncompleteInputError`)**:
   - Uncompressed base64 was ~39 KB and truncated on clipboard paste.
   - *Solution*: Compress `chatterbox_server.py` with Web `CompressionStream('gzip')` + base64 (~12 KB total), format as parenthesized quoted string literals (no `"""`), precompute in `useEffect` so clipboard writes happen synchronously inside the click gesture, and keep the `cloudflared` output loop running without `break`.
7. **`Unexpected token '<', "<!doctype "... is not valid JSON`**:
   - Occurs if a static/shared preview URL or proxy returns HTML instead of proxying `/api/chatterbox/*`.
   - *Solution*: `server.ts` has safe upstream JSON parsing + `/api` 404 JSON guard, and both `chatterboxApi.ts` and `colabDrive.ts` detect HTML responses and automatically fall back to calling the HTTPS `trycloudflare.com` server directly via CORS.

---

## 7. Google Drive Folder Schema

```text
My Drive/
└── Chatterbox Studio/
    ├── Voices/        # Reference voice audio files + <file>.meta.json sidecars
    ├── Outputs/       # Synthesized .wav files + <file>.meta.json sidecars
    ├── Transcripts/   # Private .txt transcripts + <file>.meta.json sidecars (Dropdown ONLY)
    ├── Cache/         # Persistent HF_HOME, TORCH_HOME, and Faster-Whisper weights
    └── Repo/
        └── chatterbox/  # Persistent git clone of resemble-ai/chatterbox
```

---

## 8. Verification Commands Before Committing

```bash
npm run lint   # Must exit 0 with zero TypeScript errors
npm run build  # Must build dist/ cleanly with Vite
```

When modifying `src/services/colabNotebook.ts`, also verify generated Python syntax and gzip round-trip:

```bash
npx tsx -e "import { buildColabPythonScript, buildAllInOneColabCellAsync } from './src/services/colabNotebook.ts'; import fs from 'fs'; (async () => { fs.writeFileSync('/tmp/srv.py', buildColabPythonScript()); fs.writeFileSync('/tmp/aio.py', await buildAllInOneColabCellAsync()); })();" && python3 -m py_compile /tmp/srv.py /tmp/aio.py && rm -f /tmp/srv.py /tmp/aio.py
```
