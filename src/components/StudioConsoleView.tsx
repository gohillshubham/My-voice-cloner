import { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  CheckCircle2,
  Download,
  FileAudio,
  Mic,
  Play,
  PlugZap,
  RotateCcw,
  Save,
  Square,
  Volume2,
} from 'lucide-react';
import {
  convertChatterboxVoice,
  synthesizeChatterboxTTS,
  transcribeWithColab,
} from '../services/chatterboxApi';
import type {
  ColabHealthStatus,
  GenerationMode,
  LocalAudioDraft,
  VoiceProfile,
} from '../types/studio';
import { AudioRecorderBar } from './AudioRecorderBar';

interface StudioConsoleViewProps {
  voices: VoiceProfile[];
  selectedVoiceId: string | null;
  onSelectVoiceId: (id: string | null) => void;
  scriptText: string;
  onChangeScriptText: (text: string) => void;
  mode: GenerationMode;
  onChangeMode: (mode: GenerationMode) => void;
  colabUrl: string;
  colabHealth: ColabHealthStatus | null;
  onOpenColabSetup: () => void;
  onFetchVoiceBlob: (voiceId: string) => Promise<{ blob: Blob; fileName: string }>;
  onSaveNewVoice: (draft: LocalAudioDraft, voiceName: string, notes: string) => Promise<VoiceProfile>;
  onSaveTranscript: (params: {
    text: string;
    title: string;
    engine: 'faster-whisper' | 'browser' | 'handy';
    language?: string;
    durationSec?: number;
    mode: GenerationMode;
  }) => Promise<string>;
  onSaveOutput: (params: {
    wavBlob: Blob;
    outputTitle: string;
    mode: GenerationMode;
    targetVoiceName: string;
    exaggeration?: number;
    cfgWeight?: number;
    temperature?: number;
    transcriptFileId?: string;
  }) => Promise<void>;
  onNotify: (message: string) => void;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function StudioConsoleView({
  voices,
  selectedVoiceId,
  onSelectVoiceId,
  scriptText,
  onChangeScriptText,
  mode,
  onChangeMode,
  colabUrl,
  colabHealth,
  onOpenColabSetup,
  onFetchVoiceBlob,
  onSaveNewVoice,
  onSaveTranscript,
  onSaveOutput,
  onNotify,
}: StudioConsoleViewProps) {
  const [voiceSourceTab, setVoiceSourceTab] = useState<'drive' | 'capture'>(
    voices.length > 0 ? 'drive' : 'capture',
  );
  const [refDraft, setRefDraft] = useState<LocalAudioDraft | null>(null);
  const [refName, setRefName] = useState('');
  const [refNotes, setRefNotes] = useState('');
  const [isSavingVoice, setIsSavingVoice] = useState(false);
  const [voicePreviewUrl, setVoicePreviewUrl] = useState<string | null>(null);
  const [isLoadingVoicePreview, setIsLoadingVoicePreview] = useState(false);

  // Synthesis faders
  const [exaggeration, setExaggeration] = useState(0.5);
  const [cfgWeight, setCfgWeight] = useState(0.5);
  const [temperature, setTemperature] = useState(0.8);

  // Spoken input for Speak & Transcribe + Voice-to-Voice
  const [spokenDraft, setSpokenDraft] = useState<LocalAudioDraft | null>(null);
  const [transcriptTitle, setTranscriptTitle] = useState('');
  const [autoTranscribeOnVC, setAutoTranscribeOnVC] = useState(true);
  const [lastSavedTranscriptId, setLastSavedTranscriptId] = useState<string | null>(null);

  // Free browser live dictation state
  const [isDictating, setIsDictating] = useState(false);
  const [interimDictation, setInterimDictation] = useState('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  // Pipeline state
  const [stageMessage, setStageMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [resultAudioUrl, setResultAudioUrl] = useState<string | null>(null);
  const [resultFileName, setResultFileName] = useState<string>('chatterbox_output.wav');
  const [resultSavedToDrive, setResultSavedToDrive] = useState(false);

  useEffect(() => {
    if (voices.length > 0 && !selectedVoiceId) {
      onSelectVoiceId(voices[0].id);
      setVoiceSourceTab('drive');
    }
  }, [voices, selectedVoiceId, onSelectVoiceId]);

  useEffect(() => {
    setVoicePreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [selectedVoiceId]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  const selectedDriveVoice = voices.find((v) => v.id === selectedVoiceId) ?? null;

  const resolveActiveReferenceVoice = async (): Promise<{
    blob: Blob;
    fileName: string;
    displayName: string;
  }> => {
    if (voiceSourceTab === 'drive') {
      if (!selectedDriveVoice) {
        throw new Error('Select a saved voice from Google Drive or switch to Record / Upload New.');
      }
      const fetched = await onFetchVoiceBlob(selectedDriveVoice.id);
      return {
        blob: fetched.blob,
        fileName: fetched.fileName,
        displayName: selectedDriveVoice.name,
      };
    }

    if (!refDraft) {
      throw new Error('Record or upload a reference voice clip first.');
    }
    return {
      blob: refDraft.blob,
      fileName: refDraft.fileName,
      displayName: refName.trim() || 'Captured Reference Voice',
    };
  };

  const handlePreviewDriveVoice = async () => {
    if (!selectedDriveVoice) return;
    if (voicePreviewUrl) {
      URL.revokeObjectURL(voicePreviewUrl);
      setVoicePreviewUrl(null);
      return;
    }
    setIsLoadingVoicePreview(true);
    setActionError(null);
    try {
      const { blob } = await onFetchVoiceBlob(selectedDriveVoice.id);
      setVoicePreviewUrl(URL.createObjectURL(blob));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to preview voice from Drive.');
    } finally {
      setIsLoadingVoicePreview(false);
    }
  };

  const handleSaveCapturedVoice = async () => {
    if (!refDraft) {
      setActionError('Record or upload an audio clip before saving.');
      return;
    }
    const cleanName = refName.trim() || `Voice_${new Date().toISOString().slice(11, 16).replace(':', '')}`;
    setIsSavingVoice(true);
    setActionError(null);
    try {
      const created = await onSaveNewVoice(refDraft, cleanName, refNotes.trim());
      onSelectVoiceId(created.id);
      setVoiceSourceTab('drive');
      setRefName('');
      setRefNotes('');
      setRefDraft(null);
      onNotify(`Saved "${created.name}" to Google Drive / Voices.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not save reference voice to Google Drive.');
    } finally {
      setIsSavingVoice(false);
    }
  };

  const handleToggleBrowserDictation = () => {
    if (isDictating) {
      recognitionRef.current?.stop();
      setIsDictating(false);
      setInterimDictation('');
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const RecognitionCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!RecognitionCtor) {
      setActionError(
        'Live browser speech dictation is not supported in this browser. Record audio above and transcribe via Faster-Whisper on Colab instead.',
      );
      return;
    }

    setActionError(null);
    const recognition = new RecognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = navigator.language || 'en-US';

    let finalAccumulated = scriptText.trim();

    recognition.onresult = (event) => {
      let interim = '';
      let newlyFinal = '';
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) {
          newlyFinal += `${res[0].transcript.trim()} `;
        } else {
          interim += res[0].transcript;
        }
      }
      if (newlyFinal.trim()) {
        const combined = [finalAccumulated, newlyFinal.trim()].filter(Boolean).join(' ');
        onChangeScriptText(combined);
      }
      setInterimDictation(interim);
    };

    recognition.onerror = (event) => {
      setIsDictating(false);
      setInterimDictation('');
      if (event.error && event.error !== 'no-speech' && event.error !== 'aborted') {
        setActionError(`Browser speech dictation error: ${event.error}`);
      }
    };

    recognition.onend = () => {
      setIsDictating(false);
      setInterimDictation('');
      finalAccumulated = scriptText.trim();
    };

    recognitionRef.current = recognition;
    setIsDictating(true);
    recognition.start();
  };

  const handleTranscribeSpokenClip = async () => {
    if (!spokenDraft) {
      setActionError('Record or upload spoken audio first.');
      return;
    }
    if (!colabUrl.trim()) {
      setActionError('Connect your free Colab GPU tunnel URL in Colab Setup to run open-source Faster-Whisper.');
      return;
    }

    setActionError(null);
    setStageMessage('Transcribing speech with open-source Faster-Whisper on Colab GPU…');
    try {
      const result = await transcribeWithColab(colabUrl, spokenDraft.blob, spokenDraft.fileName);
      if (!result.text.trim()) {
        throw new Error('No speech was detected in the audio clip.');
      }

      const title =
        transcriptTitle.trim() ||
        result.text.trim().split(/\s+/).slice(0, 6).join(' ') ||
        'Voice Transcript';

      setStageMessage('Saving transcript privately to Google Drive / Transcripts…');
      const fileId = await onSaveTranscript({
        text: result.text.trim(),
        title,
        engine: 'faster-whisper',
        language: result.language,
        durationSec: result.duration || spokenDraft.durationSec,
        mode: 'transcribe',
      });

      setLastSavedTranscriptId(fileId);
      onChangeScriptText(result.text.trim());
      setTranscriptTitle('');
      onNotify('Transcript saved to Google Drive — available in the Voice Transcribe dropdown.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Faster-Whisper transcription failed.');
    } finally {
      setStageMessage(null);
    }
  };

  const handleSaveManualOrDictatedTranscript = async (engine: 'browser' | 'handy') => {
    const cleanText = scriptText.trim();
    if (!cleanText) {
      setActionError('Type or dictate text before saving a transcript.');
      return;
    }
    setActionError(null);
    setStageMessage('Saving transcript to Google Drive / Transcripts…');
    try {
      const title =
        transcriptTitle.trim() ||
        cleanText.split(/\s+/).slice(0, 6).join(' ') ||
        'Voice Transcript';
      const fileId = await onSaveTranscript({
        text: cleanText,
        title,
        engine,
        mode,
      });
      setLastSavedTranscriptId(fileId);
      setTranscriptTitle('');
      onNotify('Saved privately to Google Drive — open the Voice Transcribe dropdown to view.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not save transcript to Google Drive.');
    } finally {
      setStageMessage(null);
    }
  };

  const handleGenerateTTS = async () => {
    const cleanText = scriptText.trim();
    if (!cleanText) {
      setActionError('Enter or transcribe text to synthesize.');
      return;
    }
    if (!colabUrl.trim()) {
      setActionError('Paste and connect your Colab GPU tunnel URL in Colab Setup before generating.');
      return;
    }

    setActionError(null);
    setResultSavedToDrive(false);
    setStageMessage('Preparing reference voice…');

    try {
      const refVoice = await resolveActiveReferenceVoice();
      setStageMessage(`Synthesizing "${refVoice.displayName}" via ChatterboxTTS on Colab GPU…`);

      const wavBlob = await synthesizeChatterboxTTS({
        colabUrl,
        text: cleanText,
        referenceBlob: refVoice.blob,
        referenceFileName: refVoice.fileName,
        exaggeration,
        cfgWeight,
        temperature,
        onProgress: (stage, elapsedSec) => {
          setStageMessage(`${stage} (${elapsedSec}s)`);
        },
      });

      if (resultAudioUrl) {
        URL.revokeObjectURL(resultAudioUrl);
      }
      const nextUrl = URL.createObjectURL(wavBlob);
      const outputTitle = cleanText.split(/\s+/).slice(0, 6).join(' ');
      setResultAudioUrl(nextUrl);
      setResultFileName(`${refVoice.displayName.replace(/\s+/g, '_')}_chatterbox.wav`);

      setStageMessage('Saving cloned audio to Google Drive / Outputs…');
      await onSaveOutput({
        wavBlob,
        outputTitle,
        mode: mode === 'transcribe' ? 'transcribe' : 'tts',
        targetVoiceName: refVoice.displayName,
        exaggeration,
        cfgWeight,
        temperature,
        transcriptFileId: lastSavedTranscriptId ?? undefined,
      });
      setResultSavedToDrive(true);
      onNotify('Cloned audio generated and saved to Google Drive / Outputs.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Chatterbox synthesis failed.');
    } finally {
      setStageMessage(null);
    }
  };

  const handleConvertVoiceToVoice = async () => {
    if (!spokenDraft) {
      setActionError('Record or upload source speech to convert.');
      return;
    }
    if (!colabUrl.trim()) {
      setActionError('Paste and connect your Colab GPU tunnel URL in Colab Setup before converting.');
      return;
    }

    setActionError(null);
    setResultSavedToDrive(false);
    setStageMessage('Preparing reference voice and source speech…');

    try {
      const refVoice = await resolveActiveReferenceVoice();
      setStageMessage(`Converting speech into "${refVoice.displayName}" via ChatterboxVC on Colab GPU…`);

      const vcPromise = convertChatterboxVoice({
        colabUrl,
        sourceBlob: spokenDraft.blob,
        sourceFileName: spokenDraft.fileName,
        targetVoiceBlob: refVoice.blob,
        targetVoiceFileName: refVoice.fileName,
        onProgress: (stage, elapsedSec) => {
          setStageMessage(`${stage} (${elapsedSec}s)`);
        },
      });

      let savedTranscriptId: string | undefined;
      if (autoTranscribeOnVC) {
        const [wavBlob, txResult] = await Promise.all([
          vcPromise,
          transcribeWithColab(colabUrl, spokenDraft.blob, spokenDraft.fileName).catch(() => null),
        ]);

        if (txResult?.text?.trim()) {
          const title =
            transcriptTitle.trim() ||
            txResult.text.trim().split(/\s+/).slice(0, 6).join(' ') ||
            'Voice Conversion Transcript';
          savedTranscriptId = await onSaveTranscript({
            text: txResult.text.trim(),
            title,
            engine: 'faster-whisper',
            language: txResult.language,
            durationSec: txResult.duration || spokenDraft.durationSec,
            mode: 'vc',
          });
        }

        if (resultAudioUrl) URL.revokeObjectURL(resultAudioUrl);
        setResultAudioUrl(URL.createObjectURL(wavBlob));
        setResultFileName(`${refVoice.displayName.replace(/\s+/g, '_')}_vc.wav`);

        setStageMessage('Saving converted audio to Google Drive / Outputs…');
        await onSaveOutput({
          wavBlob,
          outputTitle: `Voice Conversion · ${refVoice.displayName}`,
          mode: 'vc',
          targetVoiceName: refVoice.displayName,
          transcriptFileId: savedTranscriptId,
        });
      } else {
        const wavBlob = await vcPromise;
        if (resultAudioUrl) URL.revokeObjectURL(resultAudioUrl);
        setResultAudioUrl(URL.createObjectURL(wavBlob));
        setResultFileName(`${refVoice.displayName.replace(/\s+/g, '_')}_vc.wav`);

        setStageMessage('Saving converted audio to Google Drive / Outputs…');
        await onSaveOutput({
          wavBlob,
          outputTitle: `Voice Conversion · ${refVoice.displayName}`,
          mode: 'vc',
          targetVoiceName: refVoice.displayName,
        });
      }

      setResultSavedToDrive(true);
      onNotify(
        savedTranscriptId
          ? 'Voice converted, audio saved to Outputs, and transcript archived in Voice Transcribe.'
          : 'Voice converted and saved to Google Drive / Outputs.',
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Voice-to-Voice conversion failed.');
    } finally {
      setStageMessage(null);
    }
  };

  const isBusy = stageMessage !== null;

  return (
    <div className="space-y-6">
      {!colabHealth?.ok && (
        <div className="rounded-xl border border-[#F59E0B]/35 bg-[#16181D] px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-[#D1D5DB]">
            <span className="font-semibold text-[#F59E0B]">Colab GPU Standby</span>
            <span className="mx-2 text-[#4B5563]">·</span>
            <span>
              You can capture and save voices to Google Drive now. Connect your free Colab Cloudflare Tunnel to run Chatterbox cloning &amp; Faster-Whisper.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenColabSetup}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#F59E0B]/50 bg-[#F59E0B]/10 px-3.5 py-1.5 text-xs font-medium text-[#F59E0B] hover:bg-[#F59E0B]/20 whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <PlugZap className="h-3.5 w-3.5" />
            Open Colab Setup
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Target Reference Voice */}
        <section className="xl:col-span-5 rounded-xl border border-[#262A33] bg-[#16181D] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A33] pb-4">
            <div>
              <h2 className="text-base font-semibold text-[#F3F4F6]">Target Reference Voice</h2>
              <p className="mt-0.5 text-xs text-[#9CA3AF]">Choose a voice to clone from Drive or capture new audio.</p>
            </div>
            <div className="flex items-center gap-1 rounded-lg border border-[#262A33] bg-[#0E0F12] p-1">
              <button
                type="button"
                onClick={() => setVoiceSourceTab('drive')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  voiceSourceTab === 'drive'
                    ? 'bg-[#1D2028] text-[#F59E0B]'
                    : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                }`}
              >
                Drive Voices ({voices.length})
              </button>
              <button
                type="button"
                onClick={() => setVoiceSourceTab('capture')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  voiceSourceTab === 'capture'
                    ? 'bg-[#1D2028] text-[#F59E0B]'
                    : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                }`}
              >
                Record / Upload
              </button>
            </div>
          </div>

          {voiceSourceTab === 'drive' ? (
            voices.length === 0 ? (
              <div className="rounded-lg border border-[#262A33] bg-[#0E0F12] p-5 text-center space-y-3">
                <FileAudio className="mx-auto h-6 w-6 text-[#6B7280]" />
                <p className="text-sm font-medium text-[#F3F4F6]">No voices saved in Drive yet</p>
                <p className="text-xs text-[#9CA3AF]">
                  Switch to Record / Upload to capture a reference voice and save it to Google Drive.
                </p>
                <button
                  type="button"
                  onClick={() => setVoiceSourceTab('capture')}
                  className="rounded-lg bg-[#F59E0B] px-3.5 py-2 text-xs font-semibold text-[#0E0F12] hover:bg-[#D97706]"
                >
                  Capture Reference Voice
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label htmlFor="target-voice-select" className="block text-xs font-medium text-[#D1D5DB] mb-1.5">
                    Selected Voice Profile
                  </label>
                  <select
                    id="target-voice-select"
                    value={selectedVoiceId || ''}
                    onChange={(e) => onSelectVoiceId(e.target.value || null)}
                    className="w-full rounded-lg border border-[#262A33] bg-[#0E0F12] px-3.5 py-2.5 text-sm text-[#F3F4F6] focus:border-[#F59E0B] focus:outline-none"
                  >
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.fileName})
                      </option>
                    ))}
                  </select>
                </div>

                {selectedDriveVoice && (
                  <div className="rounded-lg border border-[#262A33] bg-[#0E0F12] p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#F3F4F6] truncate">{selectedDriveVoice.name}</p>
                        <p className="mt-0.5 text-xs text-[#9CA3AF]">
                          {selectedDriveVoice.sourceType === 'mic' ? 'Microphone sample' : 'Uploaded audio'}
                          {selectedDriveVoice.durationSec ? ` · ${selectedDriveVoice.durationSec.toFixed(1)}s` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handlePreviewDriveVoice()}
                        disabled={isLoadingVoicePreview}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#16181D] px-3 py-1.5 text-xs font-medium text-[#F3F4F6] hover:bg-[#1D2028] whitespace-nowrap shrink-0"
                      >
                        {voicePreviewUrl ? (
                          <Square className="h-3 w-3 text-[#F59E0B]" />
                        ) : (
                          <Play className="h-3 w-3 text-[#F59E0B]" />
                        )}
                        {isLoadingVoicePreview ? 'Loading…' : voicePreviewUrl ? 'Close' : 'Preview'}
                      </button>
                    </div>
                    {selectedDriveVoice.notes && (
                      <p className="text-xs leading-relaxed text-[#D1D5DB]">{selectedDriveVoice.notes}</p>
                    )}
                    {voicePreviewUrl && <audio controls autoPlay src={voicePreviewUrl} className="h-9 w-full" />}
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="space-y-4">
              <AudioRecorderBar
                label="Reference Voice Sample"
                helperText="Record 6–15 seconds of clear speech or upload a clean .wav / .mp3 clip."
                draft={refDraft}
                onChange={setRefDraft}
                disabled={isSavingVoice || isBusy}
              />

              <div className="space-y-3 pt-2 border-t border-[#262A33]">
                <div>
                  <label htmlFor="ref-voice-name" className="block text-xs font-medium text-[#D1D5DB] mb-1">
                    Voice Profile Name
                  </label>
                  <input
                    id="ref-voice-name"
                    type="text"
                    value={refName}
                    onChange={(e) => setRefName(e.target.value)}
                    placeholder="e.g. Podcast Host Voice"
                    className="w-full rounded-lg border border-[#262A33] bg-[#0E0F12] px-3 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="ref-voice-notes" className="block text-xs font-medium text-[#D1D5DB] mb-1">
                    Notes / Voice Details
                  </label>
                  <input
                    id="ref-voice-notes"
                    type="text"
                    value={refNotes}
                    onChange={(e) => setRefNotes(e.target.value)}
                    placeholder="Tone, mic, language, or usage notes"
                    className="w-full rounded-lg border border-[#262A33] bg-[#0E0F12] px-3 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => void handleSaveCapturedVoice()}
                  disabled={!refDraft || isSavingVoice}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-[#F59E0B]/50 bg-[#F59E0B]/10 px-4 py-2 text-xs font-semibold text-[#F59E0B] transition-colors hover:bg-[#F59E0B]/20 disabled:opacity-40"
                >
                  <Save className="h-3.5 w-3.5" />
                  {isSavingVoice ? 'Saving to Google Drive…' : 'Save Voice & Details to Google Drive'}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* RIGHT COLUMN: Synthesis & Voice Conversion Deck */}
        <section className="xl:col-span-7 rounded-xl border border-[#262A33] bg-[#16181D] p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#262A33] pb-4">
            <div>
              <h2 className="text-base font-semibold text-[#F3F4F6]">Synthesis &amp; Conversion Deck</h2>
              <p className="mt-0.5 text-xs text-[#9CA3AF]">
                Type a script, speak to transcribe, or convert your voice directly.
              </p>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-[#262A33] bg-[#0E0F12] p-1 self-start">
              {(
                [
                  { id: 'tts', label: 'Type Text' },
                  { id: 'transcribe', label: 'Speak & Transcribe' },
                  { id: 'vc', label: 'Voice-to-Voice' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    onChangeMode(tab.id);
                    setActionError(null);
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    mode === tab.id
                      ? 'bg-[#F59E0B] text-[#0E0F12] font-semibold'
                      : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* MODE: SPEAK & TRANSCRIBE */}
          {mode === 'transcribe' && (
            <div className="space-y-4 border-b border-[#262A33] pb-5">
              <AudioRecorderBar
                label="Speak or Upload Audio to Transcribe"
                helperText="Transcribed free with open-source Faster-Whisper on Colab and saved privately in the Voice Transcribe dropdown."
                draft={spokenDraft}
                onChange={setSpokenDraft}
                disabled={isBusy}
              />

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={transcriptTitle}
                  onChange={(e) => setTranscriptTitle(e.target.value)}
                  placeholder="Optional transcript title (auto-named if left blank)"
                  className="flex-1 rounded-lg border border-[#262A33] bg-[#0E0F12] px-3 py-2 text-xs text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#F59E0B] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleTranscribeSpokenClip()}
                  disabled={isBusy || !spokenDraft}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0E0F12] hover:bg-[#D97706] disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <AudioLines className="h-3.5 w-3.5" />
                  Transcribe with Faster-Whisper
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#9CA3AF]">
                <span>Want zero-setup live dictation without Colab, or pasting from Handy desktop?</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleBrowserDictation}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isDictating
                        ? 'border-[#DC2626] bg-[#DC2626]/15 text-[#FCA5A5]'
                        : 'border-[#262A33] bg-[#0E0F12] text-[#D1D5DB] hover:bg-[#1D2028]'
                    }`}
                  >
                    <Mic className="h-3.5 w-3.5" />
                    {isDictating ? 'Stop Live Dictation' : 'Live Browser Dictation'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveManualOrDictatedTranscript(isDictating ? 'browser' : 'handy')}
                    disabled={isBusy || !scriptText.trim()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#0E0F12] px-3 py-1.5 text-xs font-medium text-[#D1D5DB] hover:bg-[#1D2028] disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save to Voice Transcribe
                  </button>
                </div>
              </div>
              {interimDictation && (
                <p className="text-xs italic text-[#F59E0B]">Listening: {interimDictation}</p>
              )}
            </div>
          )}

          {/* SCRIPT EDITOR (Shown for Type Text and Speak & Transcribe) */}
          {(mode === 'tts' || mode === 'transcribe') && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="studio-script-textarea" className="text-xs font-medium text-[#D1D5DB]">
                    {mode === 'transcribe' ? 'Active Script (Editable Before Cloning)' : 'Speech Script'}
                  </label>
                  <div className="flex items-center gap-3 text-[11px] text-[#9CA3AF]">
                    <span className="font-mono tabular-nums">{scriptText.length} chars</span>
                    {mode === 'tts' && scriptText.trim() && (
                      <button
                        type="button"
                        onClick={() => void handleSaveManualOrDictatedTranscript('handy')}
                        disabled={isBusy}
                        className="text-[#F59E0B] hover:underline whitespace-nowrap shrink-0"
                      >
                        Save to Voice Transcribe
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  id="studio-script-textarea"
                  rows={5}
                  value={scriptText}
                  onChange={(e) => onChangeScriptText(e.target.value)}
                  placeholder={
                    mode === 'transcribe'
                      ? 'Transcribed text will appear here ready for cloning (or dictate straight in with Handy desktop)…'
                      : 'Type what you want the cloned voice to say (also works directly with Handy desktop dictation)…'
                  }
                  className="w-full rounded-lg border border-[#262A33] bg-[#0E0F12] px-3.5 py-3 text-sm leading-relaxed text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#F59E0B] focus:outline-none resize-y"
                />
              </div>

              {/* Chatterbox Parameter Faders */}
              <div className="rounded-xl border border-[#262A33] bg-[#0E0F12] p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#262A33] pb-3.5">
                  <div>
                    <span className="text-xs font-semibold text-[#F3F4F6]">Chatterbox Expression Controls</span>
                    <p className="mt-0.5 text-[11px] text-[#9CA3AF]">
                      Balanced (<span className="font-mono text-[#E5E7EB]">0.50 / 0.50 / 0.80</span>) is optimal for most voices.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'balanced', label: 'Balanced', ex: 0.5, cfg: 0.5, temp: 0.8 },
                        { id: 'calm', label: 'Calm Narration', ex: 0.35, cfg: 0.35, temp: 0.7 },
                        { id: 'expressive', label: 'Expressive', ex: 0.75, cfg: 0.35, temp: 0.85 },
                        { id: 'dramatic', label: 'Dramatic', ex: 1.0, cfg: 0.3, temp: 0.9 },
                      ] as const
                    ).map((preset) => {
                      const isActive =
                        Math.abs(exaggeration - preset.ex) < 0.01 &&
                        Math.abs(cfgWeight - preset.cfg) < 0.01 &&
                        Math.abs(temperature - preset.temp) < 0.01;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setExaggeration(preset.ex);
                            setCfgWeight(preset.cfg);
                            setTemperature(preset.temp);
                          }}
                          className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                            isActive
                              ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]'
                              : 'border-[#262A33] bg-[#16181D] text-[#9CA3AF] hover:border-[#343946] hover:text-[#F3F4F6]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => {
                        setExaggeration(0.5);
                        setCfgWeight(0.5);
                        setTemperature(0.8);
                      }}
                      title="Reset to optimal defaults"
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[#6B7280] hover:text-[#F3F4F6] transition-colors"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset
                    </button>
                  </div>
                </div>

                <div className="space-y-4">
                  {(
                    [
                      {
                        id: 'exaggeration',
                        label: 'Exaggeration',
                        hint: 'Emotional intensity · higher adds energy, lower stays calm',
                        value: exaggeration,
                        onChange: setExaggeration,
                        min: 0.25,
                        max: 1.5,
                        step: 0.05,
                        sweetMin: 0.4,
                        sweetMax: 0.75,
                        optimalLabel: '0.50 optimal',
                      },
                      {
                        id: 'cfgWeight',
                        label: 'CFG Weight',
                        hint: 'Pacing & adherence · lower slows cadence when exaggeration is high',
                        value: cfgWeight,
                        onChange: setCfgWeight,
                        min: 0.2,
                        max: 1.0,
                        step: 0.05,
                        sweetMin: 0.3,
                        sweetMax: 0.55,
                        optimalLabel: '0.50 optimal',
                      },
                      {
                        id: 'temperature',
                        label: 'Temperature',
                        hint: 'Speech variation · higher sounds livelier, lower stays steady',
                        value: temperature,
                        onChange: setTemperature,
                        min: 0.4,
                        max: 1.2,
                        step: 0.05,
                        sweetMin: 0.7,
                        sweetMax: 0.85,
                        optimalLabel: '0.80 optimal',
                      },
                    ] as const
                  ).map((ctrl) => {
                    const pct = Math.max(0, Math.min(100, ((ctrl.value - ctrl.min) / (ctrl.max - ctrl.min)) * 100));
                    const sweetStartPct = ((ctrl.sweetMin - ctrl.min) / (ctrl.max - ctrl.min)) * 100;
                    const sweetWidthPct = ((ctrl.sweetMax - ctrl.sweetMin) / (ctrl.max - ctrl.min)) * 100;
                    return (
                      <div key={ctrl.id} className="space-y-1.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <div className="min-w-0">
                            <label htmlFor={`fader-${ctrl.id}`} className="text-xs font-medium text-[#E5E7EB]">
                              {ctrl.label}
                            </label>
                            <span className="ml-2 text-[11px] text-[#6B7280] hidden sm:inline">{ctrl.hint}</span>
                          </div>
                          <span className="rounded border border-[#262A33] bg-[#16181D] px-2 py-0.5 font-mono text-xs font-medium text-[#F59E0B] tabular-nums shrink-0">
                            {ctrl.value.toFixed(2)}
                          </span>
                        </div>

                        <div className="relative flex items-center h-5">
                          <div className="pointer-events-none absolute inset-x-0 h-1.5 rounded-full bg-[#1D2028] overflow-hidden">
                            <div
                              className="absolute inset-y-0 bg-[#343946]"
                              style={{ left: `${sweetStartPct}%`, width: `${sweetWidthPct}%` }}
                            />
                            <div
                              className="absolute inset-y-0 left-0 bg-[#F59E0B]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <input
                            id={`fader-${ctrl.id}`}
                            type="range"
                            min={ctrl.min}
                            max={ctrl.max}
                            step={ctrl.step}
                            value={ctrl.value}
                            onChange={(e) => ctrl.onChange(Number(e.target.value))}
                            className="studio-fader relative z-10 w-full"
                          />
                        </div>

                        <div className="flex items-center justify-between font-mono text-[10px] text-[#6B7280] tabular-nums">
                          <span>{ctrl.min.toFixed(2)}</span>
                          <span className="text-[#9CA3AF]">{ctrl.optimalLabel}</span>
                          <span>{ctrl.max.toFixed(2)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleGenerateTTS()}
                disabled={isBusy || !scriptText.trim()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#F59E0B] px-5 py-3 text-sm font-semibold text-[#0E0F12] transition-colors hover:bg-[#D97706] disabled:opacity-45"
              >
                <Volume2 className="h-4 w-4" />
                {isBusy ? stageMessage : 'Generate Cloned Speech'}
              </button>
            </div>
          )}

          {/* MODE: VOICE-TO-VOICE CONVERSION */}
          {mode === 'vc' && (
            <div className="space-y-4">
              <AudioRecorderBar
                label="Source Speech Performance"
                helperText="Speak or upload audio—ChatterboxVC preserves your exact pacing and inflection in the target voice."
                draft={spokenDraft}
                onChange={setSpokenDraft}
                disabled={isBusy}
              />

              <label className="flex items-start gap-3 rounded-lg border border-[#262A33] bg-[#0E0F12] p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoTranscribeOnVC}
                  onChange={(e) => setAutoTranscribeOnVC(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#F59E0B]"
                />
                <div className="text-xs">
                  <p className="font-medium text-[#F3F4F6]">
                    Also transcribe speech with Faster-Whisper &amp; archive privately
                  </p>
                  <p className="mt-0.5 text-[#9CA3AF]">
                    Saves the spoken words to Google Drive / Transcripts—accessible exclusively from the Voice Transcribe dropdown.
                  </p>
                </div>
              </label>

              <button
                type="button"
                onClick={() => void handleConvertVoiceToVoice()}
                disabled={isBusy || !spokenDraft}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#F59E0B] px-5 py-3 text-sm font-semibold text-[#0E0F12] transition-colors hover:bg-[#D97706] disabled:opacity-45"
              >
                <Volume2 className="h-4 w-4" />
                {isBusy ? stageMessage : 'Convert Speech to Target Voice'}
              </button>
            </div>
          )}

          {actionError && (
            <div
              role="alert"
              className="rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/10 px-4 py-3 text-xs text-[#FCA5A5]"
            >
              {actionError}
            </div>
          )}

          {/* Generated Result Output Deck */}
          {resultAudioUrl && (
            <div className="rounded-lg border border-[#F59E0B]/40 bg-[#0E0F12] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <CheckCircle2 className="h-4 w-4 text-[#22C55E]" />
                  <span className="font-semibold text-[#F3F4F6]">Output Ready</span>
                  {resultSavedToDrive && (
                    <>
                      <span className="text-[#4B5563]">·</span>
                      <span className="text-[#9CA3AF]">Saved to Google Drive / Outputs</span>
                    </>
                  )}
                </div>
                <a
                  href={resultAudioUrl}
                  download={resultFileName}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#16181D] px-3 py-1.5 text-xs font-medium text-[#F3F4F6] hover:bg-[#1D2028]"
                >
                  <Download className="h-3.5 w-3.5 text-[#F59E0B]" />
                  Download .wav
                </a>
              </div>
              <audio controls autoPlay src={resultAudioUrl} className="h-10 w-full" />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
