import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Mic, Square, Trash2, Upload } from 'lucide-react';
import type { LocalAudioDraft } from '../types/studio';

interface AudioRecorderBarProps {
  label: string;
  helperText: string;
  draft: LocalAudioDraft | null;
  onChange: (draft: LocalAudioDraft | null) => void;
  disabled?: boolean;
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function AudioRecorderBar({
  label,
  helperText,
  draft,
  onChange,
  disabled = false,
}: AudioRecorderBarProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const startedAtRef = useRef<number>(0);

  const cleanupRecordingHandles = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      cleanupRecordingHandles();
    };
  }, []);

  const drawWaveform = (analyser: AnalyserNode) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bufferLength = analyser.fftSize;
    const dataArray = new Uint8Array(bufferLength);

    const render = () => {
      rafRef.current = requestAnimationFrame(render);
      analyser.getByteTimeDomainData(dataArray);

      const { width, height } = canvas;
      ctx.fillStyle = '#0E0F12';
      ctx.fillRect(0, 0, width, height);

      // Center zero-crossing hairline
      ctx.strokeStyle = '#262A33';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height / 2);
      ctx.lineTo(width, height / 2);
      ctx.stroke();

      // Warm amber signal trace
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 2;
      ctx.beginPath();
      const sliceWidth = width / bufferLength;
      let x = 0;
      for (let i = 0; i < bufferLength; i++) {
        const v = dataArray[i] / 128.0;
        const y = (v * height) / 2;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        x += sliceWidth;
      }
      ctx.lineTo(width, height / 2);
      ctx.stroke();
    };

    render();
  };

  const startRecording = async () => {
    setMicError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];
      startedAtRef.current = Date.now();
      setElapsedSec(0);
      setIsRecording(true);

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const durationSec = Math.max(0.1, (Date.now() - startedAtRef.current) / 1000);
        const finalType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: finalType });
        if (draft?.url) {
          URL.revokeObjectURL(draft.url);
        }
        const url = URL.createObjectURL(blob);
        onChange({
          blob,
          url,
          fileName: `mic_capture_${new Date().toISOString().slice(11, 19).replace(/:/g, '-')}.webm`,
          mimeType: finalType,
          durationSec,
          sourceType: 'mic',
        });
        cleanupRecordingHandles();
        setIsRecording(false);
      };

      recorder.start(100);
      timerRef.current = window.setInterval(() => {
        setElapsedSec((Date.now() - startedAtRef.current) / 1000);
      }, 100);

      requestAnimationFrame(() => drawWaveform(analyser));
    } catch (err) {
      cleanupRecordingHandles();
      setIsRecording(false);
      setMicError(
        err instanceof Error
          ? `Microphone unavailable: ${err.message}`
          : 'Could not access microphone. Allow microphone permissions or upload an audio file.',
      );
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    setMicError(null);
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (draft?.url) {
      URL.revokeObjectURL(draft.url);
    }
    const url = URL.createObjectURL(file);

    // Measure audio duration cleanly
    const durationSec = await new Promise<number>((resolve) => {
      const probe = new Audio();
      probe.preload = 'metadata';
      probe.onloadedmetadata = () => resolve(Number.isFinite(probe.duration) ? probe.duration : 0);
      probe.onerror = () => resolve(0);
      probe.src = url;
    });

    onChange({
      blob: file,
      url,
      fileName: file.name,
      mimeType: file.type || 'audio/wav',
      durationSec,
      sourceType: 'upload',
    });
  };

  const handleClear = () => {
    if (draft?.url) {
      URL.revokeObjectURL(draft.url);
    }
    onChange(null);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-[#F3F4F6]">{label}</p>
          <p className="text-xs text-[#9CA3AF]">{helperText}</p>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.wav,.mp3,.m4a,.webm,.ogg,.flac"
            onChange={handleFileSelected}
            className="hidden"
          />

          {!isRecording ? (
            <>
              <button
                type="button"
                onClick={startRecording}
                disabled={disabled}
                className="inline-flex items-center gap-2 rounded-lg border border-[#F59E0B]/50 bg-[#F59E0B]/10 px-3.5 py-2 text-xs font-medium text-[#F59E0B] transition-colors hover:bg-[#F59E0B]/20 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Mic className="h-3.5 w-3.5" />
                Record Mic
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={disabled}
                className="inline-flex items-center gap-2 rounded-lg border border-[#262A33] bg-[#1D2028] px-3.5 py-2 text-xs font-medium text-[#F3F4F6] transition-colors hover:border-[#343946] hover:bg-[#232731] disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Audio
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={stopRecording}
              className="inline-flex items-center gap-2 rounded-lg bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#B91C1C] whitespace-nowrap shrink-0"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Stop Recording · <span className="font-mono tabular-nums">{formatDuration(elapsedSec)}</span>
            </button>
          )}
        </div>
      </div>

      {isRecording && (
        <div className="overflow-hidden rounded-lg border border-[#DC2626]/40 bg-[#0E0F12] p-2">
          <canvas ref={canvasRef} width={640} height={68} className="h-[68px] w-full block rounded" />
        </div>
      )}

      {!isRecording && draft && (
        <div className="rounded-lg border border-[#262A33] bg-[#0E0F12] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex items-center gap-2 text-xs text-[#9CA3AF]">
              <span className="truncate font-medium text-[#F3F4F6]">{draft.fileName}</span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap shrink-0">
                {draft.sourceType === 'mic' ? 'Microphone' : 'Uploaded File'}
              </span>
              {draft.durationSec > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums whitespace-nowrap shrink-0">
                    {formatDuration(draft.durationSec)}
                  </span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={handleClear}
              disabled={disabled}
              className="rounded-md p-1.5 text-[#9CA3AF] transition-colors hover:bg-[#1D2028] hover:text-[#F87171] disabled:opacity-40"
              title="Remove audio clip"
              aria-label="Remove audio clip"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <audio controls src={draft.url} className="h-9 w-full" />
        </div>
      )}

      {micError && (
        <p className="text-xs text-[#F87171]" role="alert">
          {micError}
        </p>
      )}
    </div>
  );
}
