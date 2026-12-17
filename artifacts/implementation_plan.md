# Chatterbox Voice Studio

A dark pro-audio voice cloning studio that pairs a ready-to-run Google Colab GPU backend (running `resemble-ai/chatterbox` and open-source `faster-whisper` over Cloudflare Tunnel) with a Google Drive-connected web workstation for zero-shot text-to-speech cloning, voice-to-voice conversion, and **100% free open-source voice transcription** stored in your 5 TB Google Drive.

## User Review & Critical Decisions

> [!IMPORTANT]
> **Check on Handy (`cjpais/Handy`)**: We verified [cjpais/Handy](https://github.com/cjpais/Handy) on GitHub—it is a local **desktop application** (built in Tauri/Rust) that runs open-source Whisper models locally and pastes dictated text into whichever text box is focused, rather than a Python web/Colab server API. To keep transcription **100% free and open-source with zero paid API costs**, this revised plan replaces Google/Gemini transcription with **`SYSTRAN/faster-whisper`** (the same open-source Whisper family Handy uses) running directly on your Colab GPU alongside Chatterbox, plus full compatibility with Handy desktop dictation and free browser speech-to-text.

- **Confirmed Decision 1 — 100% Free Open-Source Transcription**: Replaces paid/cloud Gemini transcription with open-source **`faster-whisper`** (`POST /transcribe` on the same Colab GPU, weights cached in your Google Drive), plus an optional free in-browser Web Speech dictation mode and direct support for dictating with **Handy** on your desktop and saving the transcript.
- **Confirmed Decision 2 — Input & Cloning Modes**: Supports all three modes: **Type Text → Cloned Voice** (`ChatterboxTTS`), **Speak → Transcribe → Cloned Voice** (`faster-whisper` + `ChatterboxTTS`), and **Speak → Voice-to-Voice** (`ChatterboxVC`).
- **Confirmed Decision 3 — Transcript Privacy & Placement**: Every voice transcript is automatically saved as a file in Google Drive (`Chatterbox Studio/Transcripts/`) and surfaced **exclusively inside the "Voice Transcribe" dropdown menu** in the top bar—never cluttering the main studio canvas or outputs list.
- **Confirmed Decision 4 — Dual Google Drive Integration**: Your 5 TB Google Drive is connected in **both** places: mounted inside the Colab notebook (for cloning `resemble-ai/chatterbox`, caching Chatterbox + Whisper model weights, and serving Voices/Outputs/Transcripts with zero GCP billing) and optionally connected via Google Sign-In OAuth.
- **Confirmed Decision 5 — Visual Style & Tunnel**: Dark pro-audio studio theme with warm amber accents, and a zero-account **Cloudflare Tunnel** pre-configured inside the downloadable Colab notebook.

---

## 1. Overview & Core Concept

- **What It Does**: Lets you capture any reference voice (by uploading an audio file or recording via microphone), save that voice profile and its details to your Google Drive, and generate new speech in that voice by typing text, speaking to transcribe-and-clone (using free open-source Whisper on Colab), or performing direct voice-to-voice conversion powered by `resemble-ai/chatterbox`.
- **Target Audience / Persona**: Creators, developers, and voice experimenters who want 100% open-source, zero-API-cost voice cloning and transcription backed by multi-terabyte Google Drive storage.
- **Key Value**: Runs both open-source Chatterbox and open-source Faster-Whisper together on a single free Colab GPU with zero cloud AI billing—keeping model caches, voice libraries, generated clips, and private transcripts organized permanently in Google Drive.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Zero-Billing Colab-Mounted Drive or Optional Google Sign-In**:
   - Visitors land on a focused studio connect screen featuring the primary **Use Free Colab-Mounted Drive** CTA (zero GCP billing) alongside an optional official **Sign in with Google** button.
   - Automatically organizes `Chatterbox Studio/` with `Voices/`, `Outputs/`, `Transcripts/`, `Cache/`, and `Repo/chatterbox` subfolders in Google Drive.
2. **One-Click Colab GPU Connection**:
   - In **Colab Setup**, download the pre-configured `.ipynb` notebook or copy the compact gzip-encoded All-in-One Colab script and run it in Google Colab with a **T4 GPU** runtime.
   - The notebook mounts Google Drive, caches Hugging Face + Whisper weights on Drive, clones `resemble-ai/chatterbox`, installs `faster-whisper` (preserving Colab's CUDA PyTorch), starts the unified async FastAPI server (`ChatterboxTTS`, `ChatterboxVC`, `Faster-Whisper`, and Drive storage endpoints), and prints a public `https://*.trycloudflare.com` URL via Cloudflare Tunnel.
   - Paste that URL into the studio's connection bar and verify live GPU readiness.
3. **Reference Voice Capture & Saving**:
   - Upload an audio clip (`.wav`, `.mp3`, `.m4a`, `.webm`) or record directly in-browser with a real-time waveform meter.
   - Add a voice title and notes, preview playback, and save directly into `Chatterbox Studio/Voices/` on Google Drive—or select any previously saved voice from your Drive library.
4. **Voice Generation Across All Three Modes**:
   - **Type Text**: Enter script text (or dictate straight into it using the **Handy** desktop app), tune `Exaggeration`, `CFG Weight`, and `Temperature` faders (or pick one-click studio presets), and synthesize in the selected cloned voice via Cloudflare-timeout-proof async job polling.
   - **Speak & Transcribe**: Record or upload spoken audio, transcribe free via open-source `faster-whisper` on Colab (with a free browser live-dictation fallback), automatically save the transcript into `Chatterbox Studio/Transcripts/` (accessible exclusively in the **Voice Transcribe** dropdown), review/edit, and synthesize.
   - **Voice-to-Voice**: Record or upload source speech and convert it directly into the target voice via `ChatterboxVC` while preserving cadence and timing—with optional open-source `faster-whisper` background transcription saved privately into `Transcripts/`.
5. **Private Voice Transcribe Dropdown & Drive Management**:
   - Open the **Voice Transcribe** dropdown in the top header at any time to browse saved transcripts, inspect full text, load a transcript into the text cloning editor, download `.txt`, or delete (always behind an explicit confirmation dialog).
   - Play, download `.wav`, or delete saved voices and outputs—with every destructive Drive action guarded by a confirmation modal.

### Visual Identity & Theme

- **Aesthetic Direction**: Tactile dark pro-audio studio workstation inspired by mastering consoles—calm, disciplined, instrument-grade surfaces with zero neon clichés or decorative status noise.
- **Color Palette & Mood** (60-30-10 discipline):
  - `--background` (`#0E0F12`): Deep studio charcoal canvas (60%).
  - `--surface` (`#16181D`) & `--border` (`#262A33`): Flat single-elevation console modules separated by subtle 1px hairline dividers (30%).
  - `--foreground` (`#F3F4F6`) & `--muted-foreground` (`#9CA3AF`): High-contrast legible studio text with unboxed `·` separated metadata.
  - `--primary` / `--accent` (`#F59E0B`): Warm analog VU amber reserved strictly for primary actions, active waveform levels, recording/generation triggers, and focus rings (10%).
  - Semantic states paired with clear text labels: `#22C55E` (Connected/Ready), `#D97706` (Colab Standby), `#DC2626` (Recording/Error).
- **Typography & Hierarchy**:
  - *Display & Navigation*: `Plus Jakarta Sans` (SemiBold/Bold).
  - *Body & Controls*: `DM Sans` (Regular/Medium).
  - *Timecodes, Parameters & Sample Rates*: `JetBrains Mono` with `tabular-nums`.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Open-Source `faster-whisper` on Colab Instead of Paid Cloud Transcription**:
  - Bundles `SYSTRAN/faster-whisper` (`base`/`small`/`medium`, cached in Drive) inside the Colab FastAPI server alongside Chatterbox, plus free browser Web Speech dictation fallback and Handy desktop paste-and-save support.
- **Decision 2 — Hybrid Colab GPU + Express Proxy with Direct HTTPS CORS Fallback**:
  - Runs `resemble-ai/chatterbox` and `faster-whisper` inside Colab over Cloudflare Tunnel, proxied via Express (`/api/chatterbox/*`) with automatic direct-HTTPS fallback if a static preview or proxy returns HTML.
- **Decision 3 — Google Drive as Single Source of Truth (Zero-Billing Colab Mount + Optional OAuth)**:
  - Stores reference voices, generated outputs, sidecar metadata, and private transcript `.txt` files directly inside `Chatterbox Studio/{Voices,Outputs,Transcripts}` on Google Drive.

---

## 4. Technical Architecture & Data Strategy

```text
┌───────────────────────────────────────────────────────────────────────────┐
│                         Browser (React Studio UI)                         │
│                                                                           │
│  ┌─────────────────────┐   ┌───────────────────────────────────────────┐  │
│  │  Left Studio Rail   │   │  Top Header Bar                           │  │
│  │  • Studio Console   │   │  [Breadcrumb]  [Voice Transcribe ▾] [User]│  │
│  │  • Voice Library    │   └──────────────────────┬────────────────────┘  │
│  │  • Outputs          │                          │ (Exclusive Transcript │
│  │  • Colab Setup      │   ┌──────────────────────▼────────────────────┐  │
│  └─────────────────────┘   │  Active Studio Workspace                  │  │
│                            │  • Reference Voice (Upload / Mic / Drive) │  │
│  ┌─────────────────────┐   │  • Mode Switch: Text | Transcribe | V2V   │  │
│  │  Colab-Mounted Drive│   │  • Waveform Visualizer & Presets/Faders   │  │
│  │  (or Optional OAuth)│   │  • Browser Speech Fallback / Handy Paste  │  │
│  │                     │   │  • Confirmation Modal (Delete/Overwrite)  │  │
└──┴──────────┬──────────┴───┴──────────────────────┬────────────────────┴──┘
              │                                     │ /api/chatterbox/*
              │                                     │ (or direct HTTPS CORS)
              ▼                                     ▼
┌───────────────────────────────────────────────────────────────────────────┐
│                   Express Backend Server (Port 3000)                      │
│  • POST /api/chatterbox/health, /transcribe, /tts/start, /vc/start        │
│  • POST /api/chatterbox/job/status, /job/result (async polling queue)     │
│  • POST /api/chatterbox/drive/{list,voices,outputs,transcripts,file,del}  │
└────────────────────────────────────┬──────────────────────────────────────┘
                                     │ HTTPS (Cloudflare Tunnel)
                                     ▼
┌───────────────────────────────────────────────────────────────────────────┐
│                Google Colab GPU Runtime (Downloadable .ipynb)             │
│  • Mounts My Drive / Chatterbox Studio/{Voices,Outputs,Transcripts,Cache} │
│  • Unified FastAPI Server (port 8000, background warmup, async job queue) │
│      - ChatterboxTTS + ChatterboxVC + Faster-Whisper + Drive CRUD         │
│  • cloudflared tunnel -> live https://*.trycloudflare.com endpoint        │
└───────────────────────────────────────────────────────────────────────────┘
```

See `skills.md` for full engineering handoff context and `DEPENDENCIES_AND_SETUP.md` for automated setup commands.
