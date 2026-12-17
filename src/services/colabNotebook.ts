export interface ColabNotebookOptions {
  whisperModel: 'base' | 'small' | 'medium';
}

export function buildColabPythonScript(options: ColabNotebookOptions = { whisperModel: 'small' }): string {
  return `import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import uuid
from datetime import datetime, timezone

import torch
import torchaudio as ta
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
import uvicorn

DRIVE_STUDIO_DIR = "/content/drive/MyDrive/Chatterbox Studio"
VOICES_DIR = os.path.join(DRIVE_STUDIO_DIR, "Voices")
OUTPUTS_DIR = os.path.join(DRIVE_STUDIO_DIR, "Outputs")
TRANSCRIPTS_DIR = os.path.join(DRIVE_STUDIO_DIR, "Transcripts")
CACHE_DIR = os.path.join(DRIVE_STUDIO_DIR, "Cache")
REPO_SRC_DIR = os.path.join(DRIVE_STUDIO_DIR, "Repo", "chatterbox", "src")

if os.path.isdir(REPO_SRC_DIR) and REPO_SRC_DIR not in sys.path:
    sys.path.insert(0, REPO_SRC_DIR)

for d in (VOICES_DIR, OUTPUTS_DIR, TRANSCRIPTS_DIR, CACHE_DIR):
    os.makedirs(d, exist_ok=True)

os.environ["HF_HOME"] = CACHE_DIR
os.environ["TORCH_HOME"] = CACHE_DIR
os.environ["TRANSFORMERS_NO_TORCHVISION"] = "1"

ALLOWED_FOLDERS = {
    "Voices": VOICES_DIR,
    "Outputs": OUTPUTS_DIR,
    "Transcripts": TRANSCRIPTS_DIR,
}

def detect_nvidia_gpu():
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=5,
        ).strip()
        return out.splitlines()[0].strip() if out else None
    except Exception:
        return None


NVIDIA_HARDWARE_NAME = detect_nvidia_gpu()
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
GPU_NAME = torch.cuda.get_device_name(0) if torch.cuda.is_available() else (f"CPU (GPU {NVIDIA_HARDWARE_NAME} found but PyTorch has no CUDA)" if NVIDIA_HARDWARE_NAME else "CPU")
WHISPER_MODEL_NAME = "${options.whisperModel}"

app = FastAPI(title="Chatterbox Voice Studio Colab Backend")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

tts_model = None
vc_model = None
whisper_model = None
model_lock = threading.Lock()
status_message = "Server online — loading Chatterbox & Faster-Whisper in background..."
load_error = None
jobs = {}
jobs_lock = threading.Lock()


def safe_slug(value: str, fallback: str = "untitled") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_\\- ]+", "", (value or "").strip())
    cleaned = re.sub(r"\\s+", "_", cleaned)[:60]
    return cleaned or fallback


def meta_path_for(file_path: str) -> str:
    return f"{file_path}.meta.json"


def read_meta(file_path: str) -> dict:
    mp = meta_path_for(file_path)
    if os.path.exists(mp):
        try:
            with open(mp, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}
    return {}


def write_meta(file_path: str, payload: dict) -> None:
    with open(meta_path_for(file_path), "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)


def iso_mtime(file_path: str) -> str:
    ts = os.path.getmtime(file_path)
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


def ensure_tts():
    global tts_model, status_message, load_error
    with model_lock:
        if tts_model is None:
            status_message = f"Loading ChatterboxTTS on {DEVICE} (first run caches weights to Drive)..."
            print(status_message, flush=True)
            from chatterbox.tts import ChatterboxTTS
            tts_model = ChatterboxTTS.from_pretrained(device=DEVICE)
            load_error = None
            status_message = f"ChatterboxTTS ready on {GPU_NAME}"
            print(status_message, flush=True)
    return tts_model


def ensure_vc():
    global vc_model, status_message, load_error
    with model_lock:
        if vc_model is None:
            status_message = f"Loading ChatterboxVC on {DEVICE}..."
            print(status_message, flush=True)
            from chatterbox.vc import ChatterboxVC
            vc_model = ChatterboxVC.from_pretrained(device=DEVICE)
            load_error = None
            status_message = f"ChatterboxVC ready on {GPU_NAME}"
            print(status_message, flush=True)
    return vc_model


def ensure_whisper():
    global whisper_model, status_message
    with model_lock:
        if whisper_model is None:
            compute_type = "float16" if DEVICE == "cuda" else "int8"
            status_message = f"Loading Faster-Whisper ({WHISPER_MODEL_NAME}) on {DEVICE}..."
            print(status_message, flush=True)
            from faster_whisper import WhisperModel
            whisper_model = WhisperModel(
                WHISPER_MODEL_NAME,
                device=DEVICE,
                compute_type=compute_type,
                download_root=os.path.join(CACHE_DIR, "whisper"),
            )
            status_message = f"Ready on {GPU_NAME}"
            print("Faster-Whisper ready.", flush=True)
    return whisper_model


def background_warmup():
    global load_error, status_message
    try:
        ensure_whisper()
    except Exception as exc:
        load_error = f"Faster-Whisper warmup error: {exc}"
        traceback.print_exc()
    try:
        ensure_tts()
    except Exception as exc:
        load_error = f"ChatterboxTTS warmup error: {exc}"
        traceback.print_exc()
    if not load_error:
        status_message = f"All models ready on {GPU_NAME}"


@app.on_event("startup")
def on_startup():
    threading.Thread(target=background_warmup, daemon=True).start()


def normalize_to_wav(raw_bytes: bytes, suffix: str, sample_rate: int = 24000) -> str:
    in_fd, in_path = tempfile.mkstemp(suffix=suffix or ".webm")
    out_fd, out_path = tempfile.mkstemp(suffix=".wav")
    os.close(in_fd)
    os.close(out_fd)
    with open(in_path, "wb") as f:
        f.write(raw_bytes)
    try:
        cmd = [
            "ffmpeg", "-y", "-i", in_path,
            "-ac", "1", "-ar", str(sample_rate),
            "-c:a", "pcm_s16le", out_path,
        ]
        result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if result.returncode != 0:
            raise RuntimeError(result.stderr.decode("utf-8", errors="ignore")[-300:])
        return out_path
    finally:
        if os.path.exists(in_path):
            os.remove(in_path)


@app.get("/health")
def health():
    return {
        "ok": True,
        "device": DEVICE,
        "gpuName": GPU_NAME,
        "ttsLoaded": tts_model is not None,
        "vcLoaded": vc_model is not None,
        "whisperLoaded": whisper_model is not None,
        "whisperModel": WHISPER_MODEL_NAME,
        "sampleRate": getattr(tts_model, "sr", 24000) if tts_model else 24000,
        "driveMounted": os.path.isdir("/content/drive/MyDrive"),
        "nvidiaGpuDetected": NVIDIA_HARDWARE_NAME is not None,
        "statusMessage": status_message,
        "loadError": load_error,
    }


@app.get("/drive/storage")
def drive_storage():
    target = "/content/drive/MyDrive" if os.path.isdir("/content/drive/MyDrive") else DRIVE_STUDIO_DIR
    usage = shutil.disk_usage(target)
    return {"usageBytes": usage.used, "limitBytes": usage.total}


@app.get("/drive/voices")
def list_drive_voices():
    items = []
    for fname in sorted(os.listdir(VOICES_DIR), key=lambda n: os.path.getmtime(os.path.join(VOICES_DIR, n)), reverse=True):
        if fname.endswith(".meta.json") or fname.startswith("."):
            continue
        fpath = os.path.join(VOICES_DIR, fname)
        if not os.path.isfile(fpath):
            continue
        meta = read_meta(fpath)
        mime, _ = mimetypes.guess_type(fpath)
        items.append({
            "id": fname,
            "name": meta.get("voiceName") or os.path.splitext(fname)[0].replace("_", " "),
            "fileName": fname,
            "mimeType": mime or "audio/wav",
            "sizeBytes": os.path.getsize(fpath),
            "notes": meta.get("notes", ""),
            "sourceType": "mic" if meta.get("sourceType") == "mic" else "upload",
            "durationSec": meta.get("durationSec"),
            "createdTime": meta.get("createdTime") or iso_mtime(fpath),
        })
    return items


@app.post("/drive/voices")
async def save_drive_voice(
    audio: UploadFile = File(...),
    voiceName: str = Form(...),
    notes: str = Form(default=""),
    sourceType: str = Form(default="upload"),
    durationSec: str = Form(default=""),
):
    raw = await audio.read()
    ext = os.path.splitext(audio.filename or "")[1].lower() or ".webm"
    stamp = datetime.now(tz=timezone.utc).strftime("%Y%m%d_%H%M%S")
    fname = f"{safe_slug(voiceName, 'voice')}_{stamp}{ext}"
    fpath = os.path.join(VOICES_DIR, fname)
    with open(fpath, "wb") as f:
        f.write(raw)
    created_time = datetime.now(tz=timezone.utc).isoformat()
    dur_val = float(durationSec) if durationSec.strip() else None
    meta = {
        "voiceName": voiceName.strip(),
        "notes": notes.strip(),
        "sourceType": "mic" if sourceType == "mic" else "upload",
        "durationSec": dur_val,
        "createdTime": created_time,
    }
    write_meta(fpath, meta)
    return {
        "id": fname,
        "name": meta["voiceName"],
        "fileName": fname,
        "mimeType": audio.content_type or "audio/webm",
        "sizeBytes": len(raw),
        "notes": meta["notes"],
        "sourceType": meta["sourceType"],
        "durationSec": dur_val,
        "createdTime": created_time,
    }


@app.patch("/drive/voices/{file_name}")
async def update_drive_voice(
    file_name: str,
    voiceName: str = Form(...),
    notes: str = Form(default=""),
):
    safe_name = os.path.basename(file_name)
    fpath = os.path.join(VOICES_DIR, safe_name)
    if not os.path.isfile(fpath):
        raise HTTPException(status_code=404, detail="Voice file not found on Google Drive.")
    meta = read_meta(fpath)
    meta["voiceName"] = voiceName.strip()
    meta["notes"] = notes.strip()
    write_meta(fpath, meta)
    return {"ok": True}


@app.get("/drive/outputs")
def list_drive_outputs():
    items = []
    for fname in sorted(os.listdir(OUTPUTS_DIR), key=lambda n: os.path.getmtime(os.path.join(OUTPUTS_DIR, n)), reverse=True):
        if fname.endswith(".meta.json") or fname.startswith("."):
            continue
        fpath = os.path.join(OUTPUTS_DIR, fname)
        if not os.path.isfile(fpath):
            continue
        meta = read_meta(fpath)
        items.append({
            "id": fname,
            "name": meta.get("outputTitle") or os.path.splitext(fname)[0].replace("_", " "),
            "fileName": fname,
            "mimeType": "audio/wav",
            "sizeBytes": os.path.getsize(fpath),
            "mode": meta.get("mode", "tts"),
            "targetVoiceName": meta.get("targetVoiceName", "Cloned Voice"),
            "exaggeration": meta.get("exaggeration"),
            "cfgWeight": meta.get("cfgWeight"),
            "temperature": meta.get("temperature"),
            "transcriptFileId": meta.get("transcriptFileId"),
            "createdTime": meta.get("createdTime") or iso_mtime(fpath),
        })
    return items


@app.post("/drive/outputs")
async def save_drive_output(
    audio: UploadFile = File(...),
    outputTitle: str = Form(...),
    mode: str = Form(default="tts"),
    targetVoiceName: str = Form(default="Cloned Voice"),
    exaggeration: str = Form(default=""),
    cfgWeight: str = Form(default=""),
    temperature: str = Form(default=""),
    transcriptFileId: str = Form(default=""),
):
    raw = await audio.read()
    stamp = datetime.now(tz=timezone.utc).strftime("%Y%m%d_%H%M%S")
    fname = f"{safe_slug(targetVoiceName, 'voice')}_{mode}_{stamp}.wav"
    fpath = os.path.join(OUTPUTS_DIR, fname)
    with open(fpath, "wb") as f:
        f.write(raw)
    created_time = datetime.now(tz=timezone.utc).isoformat()
    meta = {
        "outputTitle": outputTitle.strip(),
        "mode": mode,
        "targetVoiceName": targetVoiceName.strip(),
        "exaggeration": float(exaggeration) if exaggeration.strip() else None,
        "cfgWeight": float(cfgWeight) if cfgWeight.strip() else None,
        "temperature": float(temperature) if temperature.strip() else None,
        "transcriptFileId": transcriptFileId.strip() or None,
        "createdTime": created_time,
    }
    write_meta(fpath, meta)
    return {
        "id": fname,
        "name": meta["outputTitle"],
        "fileName": fname,
        "mimeType": "audio/wav",
        "sizeBytes": len(raw),
        "mode": mode,
        "targetVoiceName": meta["targetVoiceName"],
        "exaggeration": meta["exaggeration"],
        "cfgWeight": meta["cfgWeight"],
        "temperature": meta["temperature"],
        "transcriptFileId": meta["transcriptFileId"],
        "createdTime": created_time,
    }


@app.get("/drive/transcripts")
def list_drive_transcripts():
    items = []
    for fname in sorted(os.listdir(TRANSCRIPTS_DIR), key=lambda n: os.path.getmtime(os.path.join(TRANSCRIPTS_DIR, n)), reverse=True):
        if fname.endswith(".meta.json") or fname.startswith("."):
            continue
        fpath = os.path.join(TRANSCRIPTS_DIR, fname)
        if not os.path.isfile(fpath):
            continue
        meta = read_meta(fpath)
        items.append({
            "id": fname,
            "title": meta.get("title") or os.path.splitext(fname)[0].replace("_", " "),
            "fileName": fname,
            "sizeBytes": os.path.getsize(fpath),
            "engine": meta.get("engine", "faster-whisper"),
            "language": meta.get("language") or None,
            "durationSec": meta.get("durationSec"),
            "mode": meta.get("mode", "transcribe"),
            "createdTime": meta.get("createdTime") or iso_mtime(fpath),
        })
    return items


@app.post("/drive/transcripts")
async def save_drive_transcript(
    text: str = Form(...),
    title: str = Form(...),
    engine: str = Form(default="faster-whisper"),
    language: str = Form(default=""),
    durationSec: str = Form(default=""),
    mode: str = Form(default="transcribe"),
):
    stamp = datetime.now(tz=timezone.utc).strftime("%Y%m%d_%H%M%S")
    fname = f"{safe_slug(title, 'transcript')}_{stamp}.txt"
    fpath = os.path.join(TRANSCRIPTS_DIR, fname)
    with open(fpath, "w", encoding="utf-8") as f:
        f.write(text)
    created_time = datetime.now(tz=timezone.utc).isoformat()
    dur_val = float(durationSec) if durationSec.strip() else None
    meta = {
        "title": title.strip(),
        "engine": engine,
        "language": language.strip() or None,
        "durationSec": dur_val,
        "mode": mode,
        "createdTime": created_time,
    }
    write_meta(fpath, meta)
    return {
        "id": fname,
        "title": meta["title"],
        "fileName": fname,
        "sizeBytes": os.path.getsize(fpath),
        "engine": engine,
        "language": meta["language"],
        "durationSec": dur_val,
        "mode": mode,
        "createdTime": created_time,
    }


@app.get("/drive/file/{folder}/{file_name}")
def read_drive_file(folder: str, file_name: str):
    if folder not in ALLOWED_FOLDERS:
        raise HTTPException(status_code=400, detail="Invalid studio folder.")
    safe_name = os.path.basename(file_name)
    fpath = os.path.join(ALLOWED_FOLDERS[folder], safe_name)
    if not os.path.isfile(fpath):
        raise HTTPException(status_code=404, detail="File not found on Google Drive.")
    mime, _ = mimetypes.guess_type(fpath)
    return FileResponse(fpath, media_type=mime or "application/octet-stream", filename=safe_name)


@app.delete("/drive/file/{folder}/{file_name}")
def delete_drive_file(folder: str, file_name: str):
    if folder not in ALLOWED_FOLDERS:
        raise HTTPException(status_code=400, detail="Invalid studio folder.")
    safe_name = os.path.basename(file_name)
    fpath = os.path.join(ALLOWED_FOLDERS[folder], safe_name)
    if os.path.isfile(fpath):
        os.remove(fpath)
    mp = meta_path_for(fpath)
    if os.path.isfile(mp):
        os.remove(mp)
    return {"ok": True}


@app.post("/transcribe")
async def transcribe_audio(
    audio: UploadFile = File(...),
    language: str = Form(default=""),
):
    raw = await audio.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty audio upload.")
    ext = os.path.splitext(audio.filename or "")[1] or ".webm"
    wav_path = None
    try:
        wav_path = normalize_to_wav(raw, ext, sample_rate=16000)
        model = ensure_whisper()
        lang_arg = language.strip() or None
        segments, info = model.transcribe(wav_path, language=lang_arg, vad_filter=True)
        transcript = " ".join(seg.text.strip() for seg in segments).strip()
        return {
            "text": transcript,
            "language": info.language,
            "duration": round(float(info.duration or 0.0), 2),
            "engine": "faster-whisper",
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Transcription failed: {exc}")
    finally:
        if wav_path and os.path.exists(wav_path):
            os.remove(wav_path)


@app.post("/tts")
async def generate_tts(
    text: str = Form(...),
    exaggeration: float = Form(0.5),
    cfg_weight: float = Form(0.5),
    temperature: float = Form(0.8),
    reference_audio: UploadFile = File(...),
):
    if not text.strip():
        raise HTTPException(status_code=400, detail="Text cannot be empty.")
    ref_bytes = await reference_audio.read()
    ext = os.path.splitext(reference_audio.filename or "")[1] or ".wav"
    ref_wav = None
    out_wav = None
    try:
        ref_wav = normalize_to_wav(ref_bytes, ext, sample_rate=24000)
        model = ensure_tts()
        wav = model.generate(
            text.strip(),
            audio_prompt_path=ref_wav,
            exaggeration=float(exaggeration),
            cfg_weight=float(cfg_weight),
            temperature=float(temperature),
        )
        out_fd, out_wav = tempfile.mkstemp(suffix=".wav")
        os.close(out_fd)
        ta.save(out_wav, wav.cpu(), model.sr)
        with open(out_wav, "rb") as f:
            payload = f.read()
        return Response(content=payload, media_type="audio/wav")
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Chatterbox TTS failed: {exc}")
    finally:
        for p in (ref_wav, out_wav):
            if p and os.path.exists(p):
                os.remove(p)


@app.post("/vc")
async def convert_voice(
    source_audio: UploadFile = File(...),
    target_voice: UploadFile = File(...),
):
    src_bytes = await source_audio.read()
    tgt_bytes = await target_voice.read()
    src_ext = os.path.splitext(source_audio.filename or "")[1] or ".webm"
    tgt_ext = os.path.splitext(target_voice.filename or "")[1] or ".wav"
    src_wav = None
    tgt_wav = None
    out_wav = None
    try:
        src_wav = normalize_to_wav(src_bytes, src_ext, sample_rate=24000)
        tgt_wav = normalize_to_wav(tgt_bytes, tgt_ext, sample_rate=24000)
        model = ensure_vc()
        wav = model.generate(audio=src_wav, target_voice_path=tgt_wav)
        out_fd, out_wav = tempfile.mkstemp(suffix=".wav")
        os.close(out_fd)
        ta.save(out_wav, wav.cpu(), model.sr)
        with open(out_wav, "rb") as f:
            payload = f.read()
        return Response(content=payload, media_type="audio/wav")
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Chatterbox VC failed: {exc}")
    finally:
        for p in (src_wav, tgt_wav, out_wav):
            if p and os.path.exists(p):
                os.remove(p)


@app.post("/tts/start")
async def start_tts_job(
    text: str = Form(...),
    exaggeration: float = Form(0.5),
    cfg_weight: float = Form(0.5),
    temperature: float = Form(0.8),
    reference_audio: UploadFile = File(...),
):
    clean_text = text.strip()
    if not clean_text:
        raise HTTPException(status_code=400, detail="Text cannot be empty.")
    ref_bytes = await reference_audio.read()
    ext = os.path.splitext(reference_audio.filename or "")[1] or ".wav"
    job_id = uuid.uuid4().hex
    started_at = time.time()
    with jobs_lock:
        jobs[job_id] = {
            "status": "running",
            "stage": f"Queued on {GPU_NAME}...",
            "error": None,
            "result_path": None,
            "started_at": started_at,
        }

    def worker():
        ref_wav = None
        try:
            with jobs_lock:
                jobs[job_id]["stage"] = "Normalizing reference audio..."
            ref_wav = normalize_to_wav(ref_bytes, ext, sample_rate=24000)
            with jobs_lock:
                jobs[job_id]["stage"] = f"Generating speech via ChatterboxTTS ({GPU_NAME})..."
            model = ensure_tts()
            wav = model.generate(
                clean_text,
                audio_prompt_path=ref_wav,
                exaggeration=float(exaggeration),
                cfg_weight=float(cfg_weight),
                temperature=float(temperature),
            )
            out_fd, out_wav = tempfile.mkstemp(suffix=".wav")
            os.close(out_fd)
            ta.save(out_wav, wav.cpu(), model.sr)
            with jobs_lock:
                jobs[job_id]["status"] = "done"
                jobs[job_id]["stage"] = "Complete"
                jobs[job_id]["result_path"] = out_wav
        except Exception as exc:
            traceback.print_exc()
            with jobs_lock:
                jobs[job_id]["status"] = "error"
                jobs[job_id]["error"] = f"Chatterbox TTS failed: {exc}"
        finally:
            if ref_wav and os.path.exists(ref_wav):
                os.remove(ref_wav)

    threading.Thread(target=worker, daemon=True).start()
    return {"jobId": job_id}


@app.post("/vc/start")
async def start_vc_job(
    source_audio: UploadFile = File(...),
    target_voice: UploadFile = File(...),
):
    src_bytes = await source_audio.read()
    tgt_bytes = await target_voice.read()
    src_ext = os.path.splitext(source_audio.filename or "")[1] or ".webm"
    tgt_ext = os.path.splitext(target_voice.filename or "")[1] or ".wav"
    job_id = uuid.uuid4().hex
    started_at = time.time()
    with jobs_lock:
        jobs[job_id] = {
            "status": "running",
            "stage": f"Queued on {GPU_NAME}...",
            "error": None,
            "result_path": None,
            "started_at": started_at,
        }

    def worker():
        src_wav = None
        tgt_wav = None
        try:
            with jobs_lock:
                jobs[job_id]["stage"] = "Normalizing source and target audio..."
            src_wav = normalize_to_wav(src_bytes, src_ext, sample_rate=24000)
            tgt_wav = normalize_to_wav(tgt_bytes, tgt_ext, sample_rate=24000)
            with jobs_lock:
                jobs[job_id]["stage"] = f"Converting voice via ChatterboxVC ({GPU_NAME})..."
            model = ensure_vc()
            wav = model.generate(audio=src_wav, target_voice_path=tgt_wav)
            out_fd, out_wav = tempfile.mkstemp(suffix=".wav")
            os.close(out_fd)
            ta.save(out_wav, wav.cpu(), model.sr)
            with jobs_lock:
                jobs[job_id]["status"] = "done"
                jobs[job_id]["stage"] = "Complete"
                jobs[job_id]["result_path"] = out_wav
        except Exception as exc:
            traceback.print_exc()
            with jobs_lock:
                jobs[job_id]["status"] = "error"
                jobs[job_id]["error"] = f"Chatterbox VC failed: {exc}"
        finally:
            for p in (src_wav, tgt_wav):
                if p and os.path.exists(p):
                    os.remove(p)

    threading.Thread(target=worker, daemon=True).start()
    return {"jobId": job_id}


@app.get("/jobs/{job_id}")
def get_job_status(job_id: str):
    with jobs_lock:
        job = jobs.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found.")
        return {
            "status": job["status"],
            "stage": job["stage"],
            "error": job["error"],
            "elapsedSec": round(time.time() - job["started_at"], 1),
        }


@app.get("/jobs/{job_id}/result")
def get_job_result(job_id: str):
    with jobs_lock:
        job = jobs.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found.")
        if job["status"] != "done" or not job["result_path"]:
            raise HTTPException(status_code=409, detail="Job audio is not ready yet.")
        result_path = job["result_path"]
        del jobs[job_id]
    try:
        with open(result_path, "rb") as f:
            payload = f.read()
        return Response(content=payload, media_type="audio/wav")
    finally:
        if os.path.exists(result_path):
            os.remove(result_path)


if __name__ == "__main__":
    print(f"Starting FastAPI immediately on 127.0.0.1:8000 (GPU: {GPU_NAME})...", flush=True)
    uvicorn.run(app, host="127.0.0.1", port=8000, log_level="info")
`;
}

export function buildColabNotebookJson(options: ColabNotebookOptions = { whisperModel: 'small' }): string {
  const serverCode = buildColabPythonScript(options);

  const cell1Lines = [
    '# 1. Mount your 5 TB Google Drive & configure persistent model caches\n',
    'from google.colab import drive\n',
    'import os\n',
    '\n',
    'drive.mount("/content/drive")\n',
    'STUDIO_ROOT = "/content/drive/MyDrive/Chatterbox Studio"\n',
    'for sub in ["Voices", "Outputs", "Transcripts", "Cache", "Repo"]:\n',
    '    os.makedirs(os.path.join(STUDIO_ROOT, sub), exist_ok=True)\n',
    '\n',
    'os.environ["HF_HOME"] = os.path.join(STUDIO_ROOT, "Cache")\n',
    'os.environ["TORCH_HOME"] = os.path.join(STUDIO_ROOT, "Cache")\n',
    'print("Mounted Google Drive studio folder:", STUDIO_ROOT)\n',
  ];

  const cell2Lines = [
    '# 2. Clone resemble-ai/chatterbox into Drive & install Colab-compatible dependencies (preserving CUDA PyTorch)\n',
    'import os, shutil, subprocess, sys, torch\n',
    '\n',
    'has_gpu = bool(shutil.which("nvidia-smi")) and subprocess.run(["nvidia-smi"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0\n',
    'print("NVIDIA GPU hardware:", "FOUND" if has_gpu else "NOT FOUND — select Runtime -> Change runtime type -> T4 GPU -> Save")\n',
    'print("Pre-install PyTorch:", torch.__version__, "| CUDA available:", torch.cuda.is_available())\n',
    '\n',
    'REPO_DIR = "/content/drive/MyDrive/Chatterbox Studio/Repo/chatterbox"\n',
    'if not os.path.exists(os.path.join(REPO_DIR, ".git")):\n',
    '    subprocess.run(["git", "clone", "https://github.com/resemble-ai/chatterbox.git", REPO_DIR], check=True)\n',
    'else:\n',
    '    print("Chatterbox repository already cloned in Google Drive:", REPO_DIR)\n',
    '\n',
    'subprocess.run("apt-get -qq update && apt-get -qq install -y ffmpeg", shell=True, check=True)\n',
    '\n',
    '# Install chatterbox, s3tokenizer & resemble-perth with --no-deps so pip never downgrades Colab CUDA PyTorch/NumPy\n',
    'subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--no-deps", "-e", REPO_DIR], check=True)\n',
    'subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--no-deps", "s3tokenizer", "resemble-perth"], check=True)\n',
    '\n',
    '# Install remaining runtime libraries without touching pre-installed CUDA PyTorch\n',
    'subprocess.run([\n',
    '    sys.executable, "-m", "pip", "install", "-q", "--upgrade-strategy", "only-if-needed",\n',
    '    "onnx", "librosa", "pydub", "soundfile", "pyyaml",\n',
    '    "conformer==0.3.2", "diffusers==0.29.0", "transformers==4.46.3",\n',
    '    "omegaconf", "safetensors", "einops", "pyloudnorm",\n',
    '    "faster-whisper", "fastapi", "uvicorn", "python-multipart",\n',
    '], check=True)\n',
    '\n',
    '# Remove mismatched torchvision (unused by Chatterbox/Whisper) to prevent torchvision::nms errors\n',
    'subprocess.run([sys.executable, "-m", "pip", "uninstall", "-y", "torchvision"], check=False)\n',
    '\n',
    '# If an NVIDIA GPU is attached but PyTorch lacks CUDA, restore CUDA PyTorch automatically\n',
    'cuda_ok = subprocess.run([sys.executable, "-c", "import sys, torch; sys.exit(0 if torch.cuda.is_available() else 1)"]).returncode == 0\n',
    'if has_gpu and not cuda_ok:\n',
    '    print("NVIDIA GPU detected without CUDA PyTorch — restoring CUDA PyTorch (cu124)...")\n',
    '    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--force-reinstall", "torch", "torchaudio", "--index-url", "https://download.pytorch.org/whl/cu124"], check=True)\n',
    '\n',
    'subprocess.run("wget -q -O /usr/local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x /usr/local/bin/cloudflared", shell=True, check=True)\n',
    'subprocess.run([sys.executable, "-c", "import torch; print(\'Post-install PyTorch:\', torch.__version__, \'| CUDA available:\', torch.cuda.is_available(), \'| Device:\', torch.cuda.get_device_name(0) if torch.cuda.is_available() else \'CPU\')"], check=True)\n',
  ];

  const cell3Lines = [
    '# 3. Write the unified ChatterboxTTS + ChatterboxVC + Faster-Whisper + Drive FastAPI server\n',
    '%%writefile /content/chatterbox_server.py\n',
    ...serverCode.split('\n').map((line, i, arr) => (i < arr.length - 1 ? `${line}\n` : line)),
  ];

  const cell4Lines = [
    '# 4. Launch FastAPI first, verify port 8000 is live, then open free Cloudflare Tunnel\n',
    'import subprocess, threading, time, re, urllib.request\n',
    '\n',
    '# Clean up any previous server instance if re-running this cell\n',
    '!pkill -f chatterbox_server.py || true\n',
    '!pkill -f cloudflared || true\n',
    'time.sleep(1)\n',
    '\n',
    'server_proc = subprocess.Popen(\n',
    '    ["python", "-u", "/content/chatterbox_server.py"],\n',
    '    stdout=subprocess.PIPE,\n',
    '    stderr=subprocess.STDOUT,\n',
    '    text=True,\n',
    '    bufsize=1,\n',
    ')\n',
    '\n',
    'def stream_server_logs():\n',
    '    for line in server_proc.stdout:\n',
    '        print("[server]", line, end="", flush=True)\n',
    '\n',
    'threading.Thread(target=stream_server_logs, daemon=True).start()\n',
    '\n',
    'print("Waiting for local FastAPI server on port 8000...", flush=True)\n',
    'server_ready = False\n',
    'for _ in range(45):\n',
    '    if server_proc.poll() is not None:\n',
    '        raise RuntimeError("chatterbox_server.py exited early! Check the [server] traceback printed above.")\n',
    '    try:\n',
    '        with urllib.request.urlopen("http://127.0.0.1:8000/health", timeout=2) as resp:\n',
    '            if resp.status == 200:\n',
    '                server_ready = True\n',
    '                break\n',
    '    except Exception:\n',
    '        time.sleep(1)\n',
    '\n',
    'if not server_ready:\n',
    '    raise RuntimeError("Local FastAPI server did not respond on port 8000 within 45s.")\n',
    '\n',
    'print("Local FastAPI server is LIVE on port 8000! Starting Cloudflare Tunnel...", flush=True)\n',
    'tunnel_proc = subprocess.Popen(\n',
    '    ["cloudflared", "tunnel", "--url", "http://127.0.0.1:8000", "--no-autoupdate"],\n',
    '    stdout=subprocess.PIPE,\n',
    '    stderr=subprocess.STDOUT,\n',
    '    text=True,\n',
    '    bufsize=1,\n',
    ')\n',
    '\n',
    'url_pattern = re.compile(r"https://[a-zA-Z0-9-]+\\.trycloudflare\\.com")\n',
    'found = False\n',
    'for line in tunnel_proc.stdout:\n',
    '    match = url_pattern.search(line)\n',
    '    if match and not found:\n',
    '        found = True\n',
    '        print("\\n" + "=" * 68, flush=True)\n',
    '        print("COPY THIS URL INTO CHATTERBOX VOICE STUDIO:", flush=True)\n',
    '        print("  " + match.group(0), flush=True)\n',
    '        print("=" * 68 + "\\n", flush=True)\n',
    '    elif "error" in line.lower():\n',
    '        print("[tunnel]", line, end="", flush=True)\n',
  ];

  const notebook = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      colab: {
        name: 'Chatterbox_Voice_Studio_GPU.ipynb',
        provenance: [],
        gpuType: 'T4',
      },
      kernelspec: {
        name: 'python3',
        display_name: 'Python 3',
      },
      accelerator: 'GPU',
    },
    cells: [
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          '# Chatterbox Voice Studio — Free Colab GPU Backend\n',
          '\n',
          'Runs **resemble-ai/chatterbox** (`ChatterboxTTS` + `ChatterboxVC`) and open-source **Faster-Whisper** transcription on a free Colab GPU, with Voices, Outputs, Transcripts, and model caches stored directly on your mounted Google Drive.\n',
          '\n',
          '1. Make sure **Runtime → Change runtime type → T4 GPU** is selected.\n',
          '2. Run all 4 cells below in order.\n',
          '3. Keep Cell 4 running, copy the printed `https://*.trycloudflare.com` URL, and paste it into **Chatterbox Voice Studio**.\n',
        ],
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: cell1Lines,
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: cell2Lines,
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: cell3Lines,
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: cell4Lines,
      },
    ],
  };

  return JSON.stringify(notebook, null, 2);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

async function gzipEncodeBase64Utf8(text: string): Promise<{ b64: string; compressed: boolean }> {
  const rawBytes = new TextEncoder().encode(text);
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('gzip');
      const writer = cs.writable.getWriter();
      const writePromise = writer.write(rawBytes).then(() => writer.close());
      const compressedBytes = new Uint8Array(await new Response(cs.readable).arrayBuffer());
      await writePromise;
      return { b64: bytesToBase64(compressedBytes), compressed: true };
    } catch {
      // Fall back to uncompressed base64 if CompressionStream fails
    }
  }
  return { b64: bytesToBase64(rawBytes), compressed: false };
}

function formatPythonStringConcat(str: string, width = 100): string {
  const lines: string[] = [];
  for (let i = 0; i < str.length; i += width) {
    lines.push(`    "${str.slice(i, i + width)}"`);
  }
  return lines.join('\n');
}

function renderAllInOneScript(payloadB64: string, compressed: boolean): string {
  const payloadLines = formatPythonStringConcat(payloadB64, 100);
  const decodeExpr = compressed
    ? 'gzip.decompress(base64.b64decode(SERVER_PAYLOAD)).decode("utf-8")'
    : 'base64.b64decode(SERVER_PAYLOAD).decode("utf-8")';

  return `# Chatterbox Voice Studio — All-in-One Google Colab GPU Cell
# Before running: Runtime -> Change runtime type -> T4 GPU -> Save
from google.colab import drive
import base64, gzip, os, re, shutil, subprocess, sys, threading, time, urllib.request

print("[1/5] Mounting Google Drive...", flush=True)
drive.mount("/content/drive")
STUDIO_ROOT = "/content/drive/MyDrive/Chatterbox Studio"
for sub in ["Voices", "Outputs", "Transcripts", "Cache", "Repo"]:
    os.makedirs(os.path.join(STUDIO_ROOT, sub), exist_ok=True)

os.environ["HF_HOME"] = os.path.join(STUDIO_ROOT, "Cache")
os.environ["TORCH_HOME"] = os.path.join(STUDIO_ROOT, "Cache")
os.environ["TRANSFORMERS_NO_TORCHVISION"] = "1"

has_gpu = bool(shutil.which("nvidia-smi")) and subprocess.run(["nvidia-smi"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
print("NVIDIA GPU hardware:", "FOUND" if has_gpu else "NOT FOUND — switch Runtime -> Change runtime type -> T4 GPU -> Save", flush=True)

print("[2/5] Preparing resemble-ai/chatterbox & installing dependencies (preserving CUDA PyTorch)...", flush=True)
REPO_DIR = os.path.join(STUDIO_ROOT, "Repo", "chatterbox")
if not os.path.exists(os.path.join(REPO_DIR, ".git")):
    subprocess.run(["git", "clone", "https://github.com/resemble-ai/chatterbox.git", REPO_DIR], check=True)
else:
    print("Chatterbox repository already cloned in Drive:", REPO_DIR, flush=True)

subprocess.run("apt-get -qq update && apt-get -qq install -y ffmpeg", shell=True, check=True)
subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--no-deps", "-e", REPO_DIR], check=True)
subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--no-deps", "s3tokenizer", "resemble-perth"], check=True)
subprocess.run([
    sys.executable, "-m", "pip", "install", "-q", "--upgrade-strategy", "only-if-needed",
    "onnx", "librosa", "pydub", "soundfile", "pyyaml",
    "conformer==0.3.2", "diffusers==0.29.0", "transformers==4.46.3",
    "omegaconf", "safetensors", "einops", "pyloudnorm",
    "faster-whisper", "fastapi", "uvicorn", "python-multipart",
], check=True)
subprocess.run([sys.executable, "-m", "pip", "uninstall", "-y", "torchvision"], check=False)

cuda_ok = subprocess.run([sys.executable, "-c", "import sys, torch; sys.exit(0 if torch.cuda.is_available() else 1)"]).returncode == 0
if has_gpu and not cuda_ok:
    print("NVIDIA GPU detected without CUDA PyTorch — restoring CUDA PyTorch (cu124)...", flush=True)
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--force-reinstall", "torch", "torchaudio", "--index-url", "https://download.pytorch.org/whl/cu124"], check=True)

subprocess.run("wget -q -O /usr/local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x /usr/local/bin/cloudflared", shell=True, check=True)
subprocess.run([sys.executable, "-c", "import torch; print('PyTorch:', torch.__version__, '| CUDA:', torch.cuda.is_available(), '| Device:', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU')"], check=True)

print("[3/5] Writing FastAPI backend to /content/chatterbox_server.py...", flush=True)
SERVER_PAYLOAD = (
${payloadLines}
)
with open("/content/chatterbox_server.py", "w", encoding="utf-8") as f:
    f.write(${decodeExpr})

print("[4/5] Starting FastAPI server on 127.0.0.1:8000...", flush=True)
subprocess.run("pkill -f chatterbox_server.py || true", shell=True)
subprocess.run("pkill -f cloudflared || true", shell=True)
time.sleep(1)

server_proc = subprocess.Popen(
    [sys.executable, "-u", "/content/chatterbox_server.py"],
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
    bufsize=1,
)

def stream_server_logs():
    for line in server_proc.stdout:
        print("[server]", line, end="", flush=True)

threading.Thread(target=stream_server_logs, daemon=True).start()

server_ready = False
for _ in range(45):
    if server_proc.poll() is not None:
        raise RuntimeError("chatterbox_server.py exited early! Inspect the [server] traceback printed above.")
    try:
        with urllib.request.urlopen("http://127.0.0.1:8000/health", timeout=2) as resp:
            if resp.status == 200:
                server_ready = True
                break
    except Exception:
        time.sleep(1)

if not server_ready:
    raise RuntimeError("Local FastAPI server did not respond on port 8000 within 45s.")

print("[5/5] Starting free Cloudflare Tunnel (keep this cell running)...", flush=True)
tunnel_proc = subprocess.Popen(
    ["cloudflared", "tunnel", "--url", "http://127.0.0.1:8000", "--no-autoupdate"],
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
    bufsize=1,
)

url_pattern = re.compile(r"https://[a-zA-Z0-9-]+\\.trycloudflare\\.com")
found = False
for line in tunnel_proc.stdout:
    match = url_pattern.search(line)
    if match and not found:
        found = True
        print("\\n" + "=" * 68, flush=True)
        print("COPY THIS URL INTO CHATTERBOX VOICE STUDIO:", flush=True)
        print("  " + match.group(0), flush=True)
        print("=" * 68 + "\\n", flush=True)
    elif "error" in line.lower():
        print("[tunnel]", line, end="", flush=True)
# END OF CHATTERBOX VOICE STUDIO SCRIPT
`;
}

export async function buildAllInOneColabCellAsync(
  options: ColabNotebookOptions = { whisperModel: 'small' }
): Promise<string> {
  const serverCode = buildColabPythonScript(options);
  const { b64, compressed } = await gzipEncodeBase64Utf8(serverCode);
  return renderAllInOneScript(b64, compressed);
}

export function buildAllInOneColabCell(options: ColabNotebookOptions = { whisperModel: 'small' }): string {
  const serverCode = buildColabPythonScript(options);
  const b64 = bytesToBase64(new TextEncoder().encode(serverCode));
  return renderAllInOneScript(b64, false);
}


