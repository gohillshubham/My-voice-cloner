import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AudioLines,
  ExternalLink,
  HardDrive,
  LogOut,
  Menu,
  Mic,
  PlugZap,
  Sliders,
  X,
} from 'lucide-react';
import { ColabSetupView } from './components/ColabSetupView';
import { ConfirmDialog } from './components/ConfirmDialog';
import { OutputsView } from './components/OutputsView';
import { SignedOutLanding } from './components/SignedOutLanding';
import { StudioConsoleView } from './components/StudioConsoleView';
import { VoiceLibraryView } from './components/VoiceLibraryView';
import { VoiceTranscribeDropdown } from './components/VoiceTranscribeDropdown';
import { checkColabHealth } from './services/chatterboxApi';
import {
  deleteFileViaColab,
  downloadFileViaColab,
  fetchColabDriveSnapshot,
  updateVoiceDetailsViaColab,
  uploadOutputViaColab,
  uploadTranscriptViaColab,
  uploadVoiceViaColab,
} from './services/colabDrive';
import { clearAccessToken, googleSignIn, initAuth, logout } from './services/firebaseAuth';
import {
  deleteDriveFile,
  downloadDriveFileBlob,
  DriveApiDisabledError,
  DriveAuthError,
  ensureStudioFolders,
  formatBytes,
  getDriveStorageInfo,
  getTranscriptContent,
  listOutputs,
  listTranscripts,
  listVoices,
  updateVoiceDetailsInDrive,
  uploadOutputToDrive,
  uploadTranscriptToDrive,
  uploadVoiceToDrive,
} from './services/googleDrive';
import type {
  ColabHealthStatus,
  ConfirmationRequest,
  DriveFolderIds,
  DriveStorageQuota,
  GeneratedOutput,
  GenerationMode,
  LocalAudioDraft,
  StudioView,
  TranscriptRecord,
  VoiceProfile,
} from './types/studio';

const COLAB_URL_STORAGE_KEY = 'chatterbox_studio_colab_url';
const STORAGE_MODE_KEY = 'chatterbox_studio_storage_mode';

type StorageMode = 'colab-drive' | 'oauth-drive';

const VIEW_TITLES: Record<StudioView, string> = {
  console: 'Studio Console',
  voices: 'Voice Library',
  outputs: 'Generated Outputs',
  colab: 'Colab GPU Setup',
};

export default function App() {
  const [storageMode, setStorageMode] = useState<StorageMode | null>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_MODE_KEY);
      return saved === 'colab-drive' ? 'colab-drive' : null;
    } catch {
      return null;
    }
  });

  // Google OAuth state (optional direct browser Drive API path)
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Google Drive workspace state (populated from EITHER Colab-mounted Drive OR OAuth Drive API)
  const [folders, setFolders] = useState<DriveFolderIds | null>(null);
  const [storageQuota, setStorageQuota] = useState<DriveStorageQuota | null>(null);
  const [voices, setVoices] = useState<VoiceProfile[]>([]);
  const [outputs, setOutputs] = useState<GeneratedOutput[]>([]);
  const [transcripts, setTranscripts] = useState<TranscriptRecord[]>([]);
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveActivationUrl, setDriveActivationUrl] = useState<string | null>(null);

  // Studio navigation & active desk state
  const [activeView, setActiveView] = useState<StudioView>('console');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string | null>(null);
  const [scriptText, setScriptText] = useState('');
  const [generationMode, setGenerationMode] = useState<GenerationMode>('tts');

  // Colab connection state
  const [colabUrl, setColabUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(COLAB_URL_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [colabHealth, setColabHealth] = useState<ColabHealthStatus | null>(null);
  const [isCheckingHealth, setIsCheckingHealth] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);

  // Global confirmation dialog & toast
  const [confirmRequest, setConfirmRequest] = useState<ConfirmationRequest | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const handleColabUrlChange = (nextUrl: string) => {
    setColabUrl(nextUrl);
    try {
      localStorage.setItem(COLAB_URL_STORAGE_KEY, nextUrl);
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleDriveError = useCallback((err: unknown): never => {
    if (err instanceof DriveAuthError) {
      clearAccessToken();
      setToken(null);
      setNeedsAuth(true);
      setAuthNotice(err.message);
    }
    throw err;
  }, []);

  const syncColabMountedDrive = useCallback(async (urlToSync: string) => {
    if (!urlToSync.trim()) return;
    setIsSyncingDrive(true);
    setDriveError(null);
    setDriveActivationUrl(null);
    try {
      const snap = await fetchColabDriveSnapshot(urlToSync.trim());
      setStorageQuota(snap.storage);
      setVoices(snap.voices);
      setOutputs(snap.outputs);
      setTranscripts(snap.transcripts);
    } catch (err) {
      setDriveError(
        err instanceof Error ? err.message : 'Unable to sync mounted Google Drive folders from Colab.',
      );
    } finally {
      setIsSyncingDrive(false);
    }
  }, []);

  const bootstrapOAuthDriveWorkspace = useCallback(async (accessToken: string) => {
    setIsSyncingDrive(true);
    setDriveError(null);
    setDriveActivationUrl(null);
    try {
      const resolvedFolders = await ensureStudioFolders(accessToken);
      setFolders(resolvedFolders);

      const [quota, voiceList, outputList, transcriptList] = await Promise.all([
        getDriveStorageInfo(accessToken),
        listVoices(accessToken, resolvedFolders.voicesId),
        listOutputs(accessToken, resolvedFolders.outputsId),
        listTranscripts(accessToken, resolvedFolders.transcriptsId),
      ]);

      setStorageQuota(quota);
      setVoices(voiceList);
      setOutputs(outputList);
      setTranscripts(transcriptList);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearAccessToken();
        setToken(null);
        setNeedsAuth(true);
        setAuthNotice(err.message);
      } else if (err instanceof DriveApiDisabledError) {
        setDriveError(err.message);
        setDriveActivationUrl(err.activationUrl);
      } else {
        setDriveError(err instanceof Error ? err.message : 'Failed to load Google Drive studio folders.');
      }
    } finally {
      setIsSyncingDrive(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setStorageMode((prev) => prev || 'oauth-drive');
        setNeedsAuth(false);
        setIsCheckingAuth(false);
        void bootstrapOAuthDriveWorkspace(accessToken);
      },
      () => {
        setUser(null);
        setToken(null);
        setIsCheckingAuth(false);
        setNeedsAuth((prevNeeds) => {
          try {
            return localStorage.getItem(STORAGE_MODE_KEY) === 'colab-drive' ? false : prevNeeds;
          } catch {
            return prevNeeds;
          }
        });
      },
    );
    return unsubscribe;
  }, [bootstrapOAuthDriveWorkspace]);

  const enterColabDriveMode = useCallback(
    (openSetupTab = true) => {
      setStorageMode('colab-drive');
      setNeedsAuth(false);
      setDriveError(null);
      setDriveActivationUrl(null);
      try {
        localStorage.setItem(STORAGE_MODE_KEY, 'colab-drive');
      } catch {
        // Ignore storage error
      }
      if (colabUrl.trim()) {
        void syncColabMountedDrive(colabUrl);
      } else if (openSetupTab) {
        setActiveView('colab');
      }
      showToast('Using free Colab-Mounted Google Drive mode (no Google Cloud billing needed).');
    },
    [colabUrl, showToast, syncColabMountedDrive],
  );

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      if (result) {
        setUser(result.user);
        setToken(result.accessToken);
        setStorageMode('oauth-drive');
        try {
          localStorage.removeItem(STORAGE_MODE_KEY);
        } catch {
          // Ignore
        }
        setNeedsAuth(false);
        await bootstrapOAuthDriveWorkspace(result.accessToken);
      }
    } catch (err) {
      setAuthNotice(
        err instanceof Error
          ? err.message
          : 'Sign-in was cancelled or blocked. You can also click "Use Free Colab-Mounted Drive" instead.',
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleExitWorkspace = async () => {
    if (token) {
      await logout();
    }
    try {
      localStorage.removeItem(STORAGE_MODE_KEY);
    } catch {
      // Ignore
    }
    setUser(null);
    setToken(null);
    setFolders(null);
    setStorageMode(null);
    setStorageQuota(null);
    setVoices([]);
    setOutputs([]);
    setTranscripts([]);
    setDriveError(null);
    setDriveActivationUrl(null);
    setNeedsAuth(true);
  };

  const handleTestColabConnection = async () => {
    if (!colabUrl.trim()) return;
    setIsCheckingHealth(true);
    setHealthError(null);
    try {
      const status = await checkColabHealth(colabUrl.trim());
      setColabHealth(status);
      showToast(`Connected to Colab GPU (${status.gpuName || status.device}).`);
      if (storageMode === 'colab-drive' || !folders) {
        await syncColabMountedDrive(colabUrl.trim());
      }
    } catch (err) {
      setColabHealth(null);
      setHealthError(err instanceof Error ? err.message : 'Unable to reach Colab server.');
    } finally {
      setIsCheckingHealth(false);
    }
  };

  const isColabDrive = storageMode === 'colab-drive' || (!token && !folders);

  const requireDriveReady = () => {
    if (isColabDrive) {
      if (!colabUrl.trim()) {
        throw new Error('Connect your Colab GPU tunnel URL in Colab Setup first to read/save files in your 5 TB Google Drive.');
      }
      return;
    }
    if (!token || !folders) {
      throw new Error('Google Drive is not connected. Switch to Free Colab-Mounted Drive or retry Google Drive sync.');
    }
  };

  const refreshVoices = async () => {
    if (isColabDrive) {
      if (!colabUrl.trim()) return;
      await syncColabMountedDrive(colabUrl);
      return;
    }
    if (!token || !folders) return;
    setIsSyncingDrive(true);
    try {
      setVoices(await listVoices(token, folders.voicesId));
    } catch (err) {
      handleDriveError(err);
    } finally {
      setIsSyncingDrive(false);
    }
  };

  const refreshOutputs = async () => {
    if (isColabDrive) {
      if (!colabUrl.trim()) return;
      await syncColabMountedDrive(colabUrl);
      return;
    }
    if (!token || !folders) return;
    setIsSyncingDrive(true);
    try {
      setOutputs(await listOutputs(token, folders.outputsId));
    } catch (err) {
      handleDriveError(err);
    } finally {
      setIsSyncingDrive(false);
    }
  };

  const refreshTranscripts = async () => {
    if (isColabDrive) {
      if (!colabUrl.trim()) return;
      await syncColabMountedDrive(colabUrl);
      return;
    }
    if (!token || !folders) return;
    setIsSyncingDrive(true);
    try {
      setTranscripts(await listTranscripts(token, folders.transcriptsId));
    } catch (err) {
      handleDriveError(err);
    } finally {
      setIsSyncingDrive(false);
    }
  };

  const handleSaveNewVoice = async (
    draft: LocalAudioDraft,
    voiceName: string,
    notes: string,
  ): Promise<VoiceProfile> => {
    requireDriveReady();
    if (isColabDrive) {
      const created = await uploadVoiceViaColab(colabUrl, draft.blob, {
        voiceName,
        notes,
        sourceType: draft.sourceType,
        durationSec: draft.durationSec,
        originalFileName: draft.fileName,
      });
      setVoices((prev) => [created, ...prev]);
      return created;
    }
    try {
      const created = await uploadVoiceToDrive(token!, folders!.voicesId, draft.blob, {
        voiceName,
        notes,
        sourceType: draft.sourceType,
        durationSec: draft.durationSec,
        originalFileName: draft.fileName,
      });
      setVoices((prev) => [created, ...prev]);
      return created;
    } catch (err) {
      return handleDriveError(err);
    }
  };

  const handleRequestUpdateVoice = (voice: VoiceProfile, newName: string, newNotes: string) => {
    setConfirmRequest({
      title: 'Update Voice Profile in Google Drive?',
      description: 'This updates the saved voice profile name and notes metadata on your Google Drive file.',
      itemName: `${voice.name} → ${newName}`,
      confirmLabel: 'Update Details',
      destructive: false,
      onConfirm: async () => {
        requireDriveReady();
        if (isColabDrive) {
          await updateVoiceDetailsViaColab(colabUrl, voice.fileName, newName, newNotes);
        } else {
          try {
            await updateVoiceDetailsInDrive(token!, voice.id, newName, newNotes);
          } catch (err) {
            handleDriveError(err);
          }
        }
        setVoices((prev) =>
          prev.map((v) => (v.id === voice.id ? { ...v, name: newName, notes: newNotes } : v)),
        );
        showToast(`Updated details for "${newName}".`);
      },
    });
  };

  const handleRequestDeleteVoice = (voice: VoiceProfile) => {
    setConfirmRequest({
      title: 'Delete Voice Profile from Google Drive?',
      description: 'This permanently deletes the reference audio file from Chatterbox Studio / Voices in your Google Drive.',
      itemName: `${voice.name} (${voice.fileName})`,
      confirmLabel: 'Delete Voice',
      destructive: true,
      onConfirm: async () => {
        requireDriveReady();
        if (isColabDrive) {
          await deleteFileViaColab(colabUrl, 'Voices', voice.fileName);
        } else {
          try {
            await deleteDriveFile(token!, voice.id);
          } catch (err) {
            handleDriveError(err);
          }
        }
        setVoices((prev) => prev.filter((v) => v.id !== voice.id));
        if (selectedVoiceId === voice.id) {
          setSelectedVoiceId(null);
        }
        showToast(`Deleted "${voice.name}" from Google Drive.`);
      },
    });
  };

  const handleRequestDeleteOutput = (output: GeneratedOutput) => {
    setConfirmRequest({
      title: 'Delete Generated Audio from Google Drive?',
      description: 'This permanently removes the generated .wav file from Chatterbox Studio / Outputs in your Google Drive.',
      itemName: output.fileName,
      confirmLabel: 'Delete Output',
      destructive: true,
      onConfirm: async () => {
        requireDriveReady();
        if (isColabDrive) {
          await deleteFileViaColab(colabUrl, 'Outputs', output.fileName);
        } else {
          try {
            await deleteDriveFile(token!, output.id);
          } catch (err) {
            handleDriveError(err);
          }
        }
        setOutputs((prev) => prev.filter((o) => o.id !== output.id));
        showToast(`Deleted "${output.name}" from Google Drive.`);
      },
    });
  };

  const handleRequestDeleteTranscript = (record: TranscriptRecord) => {
    setConfirmRequest({
      title: 'Delete Saved Transcript from Google Drive?',
      description: 'This permanently deletes the transcript file from Chatterbox Studio / Transcripts in your Google Drive.',
      itemName: `${record.title} (${record.fileName})`,
      confirmLabel: 'Delete Transcript',
      destructive: true,
      onConfirm: async () => {
        requireDriveReady();
        if (isColabDrive) {
          await deleteFileViaColab(colabUrl, 'Transcripts', record.fileName);
        } else {
          try {
            await deleteDriveFile(token!, record.id);
          } catch (err) {
            handleDriveError(err);
          }
        }
        setTranscripts((prev) => prev.filter((t) => t.id !== record.id));
        showToast(`Deleted transcript "${record.title}".`);
      },
    });
  };

  const handleSaveTranscript = async (params: {
    text: string;
    title: string;
    engine: 'faster-whisper' | 'browser' | 'handy';
    language?: string;
    durationSec?: number;
    mode: GenerationMode;
  }): Promise<string> => {
    requireDriveReady();
    if (isColabDrive) {
      const created = await uploadTranscriptViaColab(colabUrl, params.text, {
        title: params.title,
        engine: params.engine,
        language: params.language,
        durationSec: params.durationSec,
        mode: params.mode,
      });
      setTranscripts((prev) => [created, ...prev]);
      return created.id;
    }
    try {
      const created = await uploadTranscriptToDrive(token!, folders!.transcriptsId, params.text, {
        title: params.title,
        engine: params.engine,
        language: params.language,
        durationSec: params.durationSec,
        mode: params.mode,
      });
      setTranscripts((prev) => [created, ...prev]);
      return created.id;
    } catch (err) {
      return handleDriveError(err);
    }
  };

  const handleSaveOutput = async (params: {
    wavBlob: Blob;
    outputTitle: string;
    mode: GenerationMode;
    targetVoiceName: string;
    exaggeration?: number;
    cfgWeight?: number;
    temperature?: number;
    transcriptFileId?: string;
  }) => {
    requireDriveReady();
    if (isColabDrive) {
      const created = await uploadOutputViaColab(colabUrl, params.wavBlob, params);
      setOutputs((prev) => [created, ...prev]);
      return;
    }
    try {
      const created = await uploadOutputToDrive(token!, folders!.outputsId, params.wavBlob, params);
      setOutputs((prev) => [created, ...prev]);
    } catch (err) {
      handleDriveError(err);
    }
  };

  const handleFetchVoiceBlob = async (voiceId: string) => {
    requireDriveReady();
    const voice = voices.find((v) => v.id === voiceId);
    if (isColabDrive) {
      const blob = await downloadFileViaColab(colabUrl, 'Voices', voice?.fileName || voiceId);
      return { blob, fileName: voice?.fileName || 'reference.wav' };
    }
    try {
      const blob = await downloadDriveFileBlob(token!, voiceId);
      return { blob, fileName: voice?.fileName || 'reference.wav' };
    } catch (err) {
      return handleDriveError(err);
    }
  };

  const handleFetchVoiceAudioUrl = async (voiceId: string): Promise<string> => {
    const { blob } = await handleFetchVoiceBlob(voiceId);
    return URL.createObjectURL(blob);
  };

  const handleFetchOutputAudioUrl = async (fileId: string): Promise<string> => {
    requireDriveReady();
    const output = outputs.find((o) => o.id === fileId);
    if (isColabDrive) {
      const blob = await downloadFileViaColab(colabUrl, 'Outputs', output?.fileName || fileId);
      return URL.createObjectURL(blob);
    }
    try {
      const blob = await downloadDriveFileBlob(token!, fileId);
      return URL.createObjectURL(blob);
    } catch (err) {
      return handleDriveError(err);
    }
  };

  const handleReadTranscript = async (fileId: string): Promise<string> => {
    requireDriveReady();
    const record = transcripts.find((t) => t.id === fileId);
    if (isColabDrive) {
      const blob = await downloadFileViaColab(colabUrl, 'Transcripts', record?.fileName || fileId);
      return blob.text();
    }
    try {
      return await getTranscriptContent(token!, fileId);
    } catch (err) {
      return handleDriveError(err);
    }
  };

  if (isCheckingAuth && storageMode !== 'colab-drive') {
    return (
      <div className="min-h-screen bg-[#0E0F12] flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="mx-auto h-7 w-7 rounded-full border-2 border-[#262A33] border-t-[#F59E0B] animate-spin" />
          <p className="text-xs text-[#9CA3AF]">Preparing Chatterbox Voice Studio…</p>
        </div>
      </div>
    );
  }

  if (needsAuth && storageMode !== 'colab-drive') {
    return (
      <SignedOutLanding
        onSignIn={() => void handleLogin()}
        onContinueWithColabDrive={() => enterColabDriveMode(true)}
        isSigningIn={isLoggingIn}
        notice={authNotice}
      />
    );
  }

  const usagePercent =
    storageQuota && storageQuota.limitBytes > 0
      ? Math.min(100, (storageQuota.usageBytes / storageQuota.limitBytes) * 100)
      : 0;

  const navItems: Array<{ id: StudioView; label: string; icon: typeof Sliders; count?: number }> = [
    { id: 'console', label: 'Studio Console', icon: Sliders },
    { id: 'voices', label: 'Voice Library', icon: Mic, count: voices.length },
    { id: 'outputs', label: 'Outputs', icon: AudioLines, count: outputs.length },
    { id: 'colab', label: 'Colab Setup', icon: PlugZap },
  ];

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <div className="px-2 pt-1 flex items-center justify-between">
          <span className="font-display text-base font-bold tracking-tight text-[#F3F4F6] whitespace-nowrap">
            Chatterbox Studio
          </span>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden rounded-md p-1 text-[#9CA3AF] hover:text-[#F3F4F6]"
            aria-label="Close menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="space-y-1" aria-label="Studio navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveView(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#1D2028] text-[#F59E0B]'
                    : 'text-[#9CA3AF] hover:bg-[#16181D] hover:text-[#F3F4F6]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.count !== undefined && (
                  <span className="font-mono text-xs text-[#6B7280] tabular-nums">{item.count}</span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 border-t border-[#262A33] pt-4">
        {/* Real Colab GPU status */}
        <button
          type="button"
          onClick={() => {
            setActiveView('colab');
            setMobileNavOpen(false);
          }}
          className="w-full rounded-lg border border-[#262A33] bg-[#0E0F12] px-3 py-2.5 text-left transition-colors hover:border-[#343946]"
        >
          <p className="text-[11px] text-[#9CA3AF]">Colab GPU Engine</p>
          <p
            className={`mt-1 text-xs font-semibold truncate ${
              colabHealth?.ok ? 'text-[#22C55E]' : 'text-[#D97706]'
            }`}
          >
            {colabHealth?.ok ? `Connected · ${colabHealth.gpuName || colabHealth.device}` : 'Standby · Configure Tunnel'}
          </p>
        </button>

        {/* Real Google Drive storage quota */}
        <div className="rounded-lg border border-[#262A33] bg-[#0E0F12] px-3 py-2.5 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1.5 text-[#D1D5DB] font-medium">
              <HardDrive className="h-3.5 w-3.5 text-[#F59E0B]" />
              {isColabDrive ? 'Colab Drive' : 'Google Drive'}
            </span>
            <span className="font-mono text-[#9CA3AF] tabular-nums">
              {storageQuota && storageQuota.limitBytes > 0
                ? `${formatBytes(storageQuota.usageBytes)} / ${formatBytes(storageQuota.limitBytes)}`
                : isColabDrive
                  ? colabHealth?.ok
                    ? 'Mounted'
                    : 'Awaiting Colab'
                  : 'Connected'}
            </span>
          </div>
          {storageQuota && storageQuota.limitBytes > 0 && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#262A33]">
              <div
                className="h-full bg-[#F59E0B] transition-all duration-300"
                style={{ width: `${Math.max(2, usagePercent)}%` }}
              />
            </div>
          )}
          <p className="font-mono text-[10px] text-[#6B7280] truncate">
            My Drive / Chatterbox Studio
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0E0F12] text-[#F3F4F6] flex">
      {/* Desktop Left Rail */}
      <aside className="hidden lg:block w-[260px] shrink-0 border-r border-[#262A33] bg-[#121419] sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[260px] bg-[#121419] border-r border-[#262A33] h-full">
            {renderSidebarContent()}
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-black/70"
            aria-label="Close navigation overlay"
          />
        </div>
      )}

      {/* Right Main Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Studio Bar */}
        <header className="sticky top-0 z-30 border-b border-[#262A33] bg-[#0E0F12]/95 backdrop-blur px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden rounded-md border border-[#262A33] p-2 text-[#D1D5DB] hover:bg-[#16181D]"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-[#6B7280] whitespace-nowrap">Chatterbox Studio</span>
              <span className="hidden sm:inline text-[#343946]" aria-hidden="true">/</span>
              <span className="font-semibold text-[#F3F4F6] truncate">{VIEW_TITLES[activeView]}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* EXCLUSIVE Voice Transcribe Dropdown Menu */}
            <VoiceTranscribeDropdown
              transcripts={transcripts}
              isLoading={isSyncingDrive}
              onRefresh={refreshTranscripts}
              onReadTranscript={handleReadTranscript}
              onLoadIntoStudio={(text) => {
                setScriptText(text);
                setGenerationMode('tts');
                setActiveView('console');
                showToast('Loaded transcript into Studio Console.');
              }}
              onRequestDelete={handleRequestDeleteTranscript}
            />

            {/* Mode / Account Control */}
            <div className="hidden md:flex items-center gap-2.5 border-l border-[#262A33] pl-3">
              <span className="max-w-[175px] truncate text-xs text-[#9CA3AF]">
                {isColabDrive ? 'Colab-Mounted Drive' : user?.email || user?.displayName || 'Google Drive'}
              </span>
              <button
                type="button"
                onClick={() => void handleExitWorkspace()}
                className="rounded-md border border-[#262A33] p-1.5 text-[#9CA3AF] transition-colors hover:bg-[#16181D] hover:text-[#F3F4F6]"
                title={isColabDrive ? 'Switch connection mode' : 'Sign out'}
                aria-label={isColabDrive ? 'Switch connection mode' : 'Sign out'}
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 mx-auto w-full max-w-[1240px] px-4 sm:px-6 py-6 space-y-6">
          {driveError && (
            <div
              role="alert"
              className="rounded-xl border border-[#DC2626]/40 bg-[#DC2626]/10 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-[#FCA5A5]"
            >
              <span className="max-w-2xl leading-relaxed">{driveError}</span>
              <div className="flex flex-wrap items-center gap-2">
                {driveActivationUrl && (
                  <button
                    type="button"
                    onClick={() => enterColabDriveMode(true)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#F59E0B] px-3 py-1.5 font-semibold text-[#0E0F12] hover:bg-[#D97706] whitespace-nowrap shrink-0"
                  >
                    <HardDrive className="h-3.5 w-3.5" />
                    Use Free Colab-Mounted Drive (No Billing)
                  </button>
                )}
                {driveActivationUrl && (
                  <a
                    href={driveActivationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#16181D] px-3 py-1.5 font-medium text-[#E5E7EB] hover:bg-[#1D2028] whitespace-nowrap shrink-0"
                  >
                    Google Cloud Console
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() =>
                    isColabDrive
                      ? void syncColabMountedDrive(colabUrl)
                      : token && void bootstrapOAuthDriveWorkspace(token)
                  }
                  className="rounded-md border border-[#DC2626]/50 px-3 py-1.5 font-medium text-white hover:bg-[#DC2626]/20 whitespace-nowrap shrink-0"
                >
                  Retry Sync
                </button>
              </div>
            </div>
          )}

          {activeView === 'console' && (
            <StudioConsoleView
              voices={voices}
              selectedVoiceId={selectedVoiceId}
              onSelectVoiceId={setSelectedVoiceId}
              scriptText={scriptText}
              onChangeScriptText={setScriptText}
              mode={generationMode}
              onChangeMode={setGenerationMode}
              colabUrl={colabUrl}
              colabHealth={colabHealth}
              onOpenColabSetup={() => setActiveView('colab')}
              onFetchVoiceBlob={handleFetchVoiceBlob}
              onSaveNewVoice={handleSaveNewVoice}
              onSaveTranscript={handleSaveTranscript}
              onSaveOutput={handleSaveOutput}
              onNotify={showToast}
            />
          )}

          {activeView === 'voices' && (
            <VoiceLibraryView
              voices={voices}
              isLoading={isSyncingDrive}
              selectedVoiceId={selectedVoiceId}
              onSelectVoiceForStudio={(id) => {
                setSelectedVoiceId(id);
                setActiveView('console');
              }}
              onRefresh={refreshVoices}
              onSaveNewVoice={async (draft, name, notes) => {
                await handleSaveNewVoice(draft, name, notes);
                showToast(`Saved "${name}" to Google Drive / Voices.`);
              }}
              onRequestUpdateVoice={handleRequestUpdateVoice}
              onRequestDeleteVoice={handleRequestDeleteVoice}
              onFetchVoiceAudioUrl={handleFetchVoiceAudioUrl}
            />
          )}

          {activeView === 'outputs' && (
            <OutputsView
              outputs={outputs}
              isLoading={isSyncingDrive}
              onRefresh={refreshOutputs}
              onFetchOutputAudioUrl={handleFetchOutputAudioUrl}
              onRequestDeleteOutput={handleRequestDeleteOutput}
              onGoToStudio={() => setActiveView('console')}
            />
          )}

          {activeView === 'colab' && (
            <ColabSetupView
              colabUrl={colabUrl}
              onChangeColabUrl={handleColabUrlChange}
              health={colabHealth}
              isCheckingHealth={isCheckingHealth}
              healthError={healthError}
              onTestConnection={handleTestColabConnection}
            />
          )}
        </main>
      </div>

      {/* Explicit Confirmation Modal for Drive Deletes & Updates */}
      <ConfirmDialog request={confirmRequest} onClose={() => setConfirmRequest(null)} />

      {/* Ephemeral Feedback Toast */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-40 max-w-md rounded-lg border border-[#343946] bg-[#1D2028] px-4 py-3 text-xs font-medium text-[#F3F4F6] shadow-2xl"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
