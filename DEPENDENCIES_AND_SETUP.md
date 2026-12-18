# Dependencies & Automated Cross-Platform Setup — Chatterbox Voice Studio

This guide documents **every dependency** (Web/Node.js frontend + Express proxy + Google Colab GPU Python backend) and provides **copy-paste one-shot commands** so anyone can clone and run **Chatterbox Voice Studio** automatically on macOS, Linux, Windows, or Google Colab.

---

## 1. Prerequisites

| Requirement | Version | Purpose |
| :--- | :--- | :--- |
| **Node.js** | `>= 20.x` (LTS recommended) | Runs Vite 8 frontend & Express 4 TypeScript server (`server.ts`) |
| **npm** (or **Bun**) | `npm >= 10` (bundled with Node 20+) | Installs frontend/backend JS dependencies |
| **Google Colab** (free tier) | T4 GPU runtime (`Python 3.10–3.13`) | Runs open-source `resemble-ai/chatterbox` & `faster-whisper` for `$0` |
| **Google Drive** | Any Google account (e.g., 5 TB plan) | Stores `Voices/`, `Outputs/`, `Transcripts/`, `Cache/`, and `Repo/chatterbox` |

> **Zero Paid API Cost**: No Gemini API key, OpenAI API key, or Google Cloud billing setup is required. Both voice cloning (`resemble-ai/chatterbox`) and speech-to-text (`faster-whisper`) run 100% open-source on your Colab GPU, and Drive storage works directly via Colab's native `drive.mount("/content/drive")`.

---

## 2. One-Command Automatic Setup (Any System)

### macOS & Linux (Bash / Zsh)

```bash
# Clone the repo, install all Node dependencies, create .env, and launch on http://localhost:3000
npm install && [ -f .env ] || cp .env.example .env && npm run dev
```

### Windows (PowerShell)

```powershell
# Install all Node dependencies, create .env if missing, and launch on http://localhost:3000
npm install; if (-not (Test-Path .env)) { Copy-Item .env.example .env }; npm run dev
```

### Production Build & Run (Any OS)

```bash
npm install
npm run lint        # TypeScript type-check (tsc --noEmit)
npm run build       # Builds production Vite bundle into dist/
NODE_ENV=production npx tsx server.ts
```

> The server binds to **`http://0.0.0.0:3000`** (`http://localhost:3000`).

---

## 3. Node.js / Web App Dependencies (`package.json`)

### Runtime Dependencies (`dependencies`)

| Package | Version | Role |
| :--- | :--- | :--- |
| `react` | `^19.0.1` | UI component library |
| `react-dom` | `^19.0.1` | React DOM renderer |
| `express` | `^4.21.2` | Backend HTTP server & anti-SSRF Colab proxy (`/api/chatterbox/*`) |
| `multer` | `^2.5.0` | Multipart audio upload handling (50 MB in-memory buffer limit) |
| `@types/multer` | `^2.3.0` | TypeScript definitions for `multer` |
| `firebase` | `^13.5.1` | Optional client-side Google Sign-In OAuth (`GoogleAuthProvider` for direct Drive API mode) |
| `lucide-react` | `^0.546.0` | Studio UI icons |
| `dotenv` | `^17.2.3` | Loads `.env` configuration in `server.ts` |
| `vite` | `^8.3.0` | Dev middleware (`vite.middlewares`) and production bundler |
| `@vitejs/plugin-react` | `^6.1.1` | React Fast Refresh / JSX transform for Vite |
| `@tailwindcss/vite` | `^4.3.3` | Tailwind CSS v4 Vite integration |
| `@google/genai` | `^2.4.0` | Template dependency (not invoked at runtime; app runs 100% open-source) |

### Development Dependencies (`devDependencies`)

| Package | Version | Role |
| :--- | :--- | :--- |
| `typescript` | `^7.0.2` | TypeScript compiler (`tsc --noEmit`) |
| `tsx` | `^4.21.0` | Executes `server.ts` directly without manual transpilation |
| `tailwindcss` | `^4.3.3` | Utility CSS framework (`@import "tailwindcss";` in `src/index.css`) |
| `autoprefixer` | `^10.4.21` | CSS vendor prefixing |
| `esbuild` | `^0.25.0` | Fast JS/TS bundler used under Vite |
| `@types/node` | `^22.14.0` | Node.js TypeScript types |
| `@types/express` | `^4.17.21` | Express TypeScript types |
| `@types/react` | `^19.3.0` | React TypeScript types |
| `@types/react-dom` | `^19.3.0` | React DOM TypeScript types |

### Re-install All Web Packages From Scratch (Fresh Project Bootstrap)

```bash
npm install react@^19.0.1 react-dom@^19.0.1 express@^4.21.2 multer@^2.5.0 @types/multer@^2.3.0 firebase@^13.5.1 lucide-react@^0.546.0 dotenv@^17.2.3 vite@^8.3.0 @vitejs/plugin-react@^6.1.1 @tailwindcss/vite@^4.3.3

npm install -D typescript@^7.0.2 tsx@^4.21.0 tailwindcss@^4.3.3 autoprefixer@^10.4.21 esbuild@^0.25.0 @types/node@^22.14.0 @types/express@^4.17.21 @types/react@^19.3.0 @types/react-dom@^19.3.0
```

### NPM Scripts

| Script | Command | Description |
| :--- | :--- | :--- |
| `npm run dev` | `tsx server.ts` | Starts Express + Vite dev server on port `3000` |
| `npm run build` | `vite build` | Compiles production frontend into `dist/` |
| `npm run lint` | `tsc --noEmit` | Strict TypeScript check across frontend and `server.ts` |
| `npm run preview` | `vite preview` | Previews static `dist/` build (direct HTTPS CORS fallback to Colab works here too) |
| `npm run clean` | `rm -rf dist server.js` | Removes generated build artifacts |

---

## 4. Google Colab GPU Backend Dependencies (Python + System)

The web app automatically generates a ready-to-run **`.ipynb` notebook** and a compressed **All-in-One Colab Script** inside **Colab Setup** (`src/services/colabNotebook.ts`). Below are every system binary and Python package installed in Colab (or on any local Linux machine with an NVIDIA CUDA GPU):

### System Binaries

| Binary | Install Command | Role |
| :--- | :--- | :--- |
| `ffmpeg` | `apt-get update && apt-get install -y ffmpeg` | Normalizes uploaded/recorded `.webm`, `.mp3`, `.m4a`, `.wav` to mono PCM WAV (24 kHz for Chatterbox, 16 kHz for Faster-Whisper) |
| `cloudflared` | `wget -q -O /usr/local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x /usr/local/bin/cloudflared` | Free zero-account HTTPS tunnel (`https://*.trycloudflare.com`) to port `8000` |

### Python Packages

| Package | Pin / Flag | Role |
| :--- | :--- | :--- |
| `torch` & `torchaudio` | Pre-installed Colab CUDA build (or `--index-url https://download.pytorch.org/whl/cu124`) | GPU inference & WAV saving |
| `resemble-ai/chatterbox` | `pip install --no-deps -e "<DRIVE>/Repo/chatterbox"` | `ChatterboxTTS` (zero-shot voice cloning) & `ChatterboxVC` (voice-to-voice conversion) |
| `s3tokenizer` | `pip install --no-deps s3tokenizer` | Semantic speech tokenizer for Chatterbox (installed with `--no-deps` to preserve CUDA PyTorch) |
| `resemble-perth` | `pip install --no-deps resemble-perth` | Resemble PerTh watermarking module required by Chatterbox |
| `onnx` | latest | Runtime dependency of `s3tokenizer` |
| `librosa`, `pydub`, `soundfile`, `pyyaml` | latest | Audio DSP & `resemble-perth` runtime dependencies |
| `conformer==0.3.2` | pinned | Acoustic model architecture required by Chatterbox |
| `diffusers==0.29.0` | pinned | Diffusion decoder pipeline required by Chatterbox |
| `transformers==4.46.3` | pinned | Llama backbone required by Chatterbox |
| `omegaconf`, `safetensors`, `einops`, `pyloudnorm` | latest | Model config, tensor loading, and loudness normalization |
| `faster-whisper` | latest | 100% free open-source GPU speech-to-text (`base`, `small`, or `medium`) |
| `fastapi`, `uvicorn`, `python-multipart` | latest | Async HTTP API server on `127.0.0.1:8000` |
| `torchvision` | **Explicitly UNINSTALLED** (`pip uninstall -y torchvision`) | Prevents `RuntimeError: operator torchvision::nms does not exist` inside `transformers` |

### Manual Standalone Python Setup Command (Colab or Local NVIDIA Linux GPU)

```bash
# 1. System tools
apt-get -qq update && apt-get -qq install -y ffmpeg
wget -q -O /usr/local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x /usr/local/bin/cloudflared

# 2. Clone Chatterbox
git clone https://github.com/resemble-ai/chatterbox.git ./chatterbox

# 3. Install Python dependencies while preserving CUDA PyTorch
python3 -m pip install -q --no-deps -e ./chatterbox
python3 -m pip install -q --no-deps s3tokenizer resemble-perth
python3 -m pip install -q --upgrade-strategy only-if-needed \
  onnx librosa pydub soundfile pyyaml \
  conformer==0.3.2 diffusers==0.29.0 transformers==4.46.3 \
  omegaconf safetensors einops pyloudnorm \
  faster-whisper fastapi uvicorn python-multipart
python3 -m pip uninstall -y torchvision

# 4. (Only if nvidia-smi detects a GPU but torch.cuda.is_available() is False)
python3 -m pip install -q --force-reinstall torch torchaudio --index-url https://download.pytorch.org/whl/cu124
```

---

## 5. Environment Variables (`.env`)

See `.env.example`:

- `APP_URL` — Public URL of the web app (optional locally; defaults to `http://localhost:3000`).
- `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` — Optional client-side Firebase OAuth settings, only needed if using direct Google Drive API Sign-In instead of zero-billing **Colab-Mounted Drive** mode. Never commit live keys to Git (`firebase-applet-config.json` and `.env` are gitignored).

---

## 6. Included Artifacts

- `artifacts/implementation_plan.md` — Original product & technical architecture plan approved before implementation.
- `skills.md` — Complete AI engineering handoff guide with architecture, invariants, design tokens, and troubleshooting history.
