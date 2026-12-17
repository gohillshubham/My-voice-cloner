import { useState } from 'react';
import {
  Check,
  Edit3,
  Mic,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { formatBytes } from '../services/googleDrive';
import type { LocalAudioDraft, VoiceProfile } from '../types/studio';
import { AudioRecorderBar } from './AudioRecorderBar';

interface VoiceLibraryViewProps {
  voices: VoiceProfile[];
  isLoading: boolean;
  selectedVoiceId: string | null;
  onSelectVoiceForStudio: (voiceId: string) => void;
  onRefresh: () => Promise<void>;
  onSaveNewVoice: (draft: LocalAudioDraft, voiceName: string, notes: string) => Promise<void>;
  onRequestUpdateVoice: (voice: VoiceProfile, newName: string, newNotes: string) => void;
  onRequestDeleteVoice: (voice: VoiceProfile) => void;
  onFetchVoiceAudioUrl: (voiceId: string) => Promise<string>;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

export function VoiceLibraryView({
  voices,
  isLoading,
  selectedVoiceId,
  onSelectVoiceForStudio,
  onRefresh,
  onSaveNewVoice,
  onRequestUpdateVoice,
  onRequestDeleteVoice,
  onFetchVoiceAudioUrl,
}: VoiceLibraryViewProps) {
  const [query, setQuery] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newDraft, setNewDraft] = useState<LocalAudioDraft | null>(null);
  const [newName, setNewName] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [loadingAudioId, setLoadingAudioId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editNotes, setEditNotes] = useState('');

  const filtered = voices.filter((voice) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      voice.name.toLowerCase().includes(q) ||
      voice.notes.toLowerCase().includes(q) ||
      voice.fileName.toLowerCase().includes(q)
    );
  });

  const handleSave = async () => {
    if (!newDraft) {
      setSaveError('Record or upload a reference voice sample first.');
      return;
    }
    if (!newName.trim()) {
      setSaveError('Enter a name for this voice profile.');
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    try {
      await onSaveNewVoice(newDraft, newName.trim(), newNotes.trim());
      setNewDraft(null);
      setNewName('');
      setNewNotes('');
      setShowAddForm(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to upload voice to Google Drive.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleLoadPreview = async (voiceId: string) => {
    if (playingId === voiceId) {
      setPlayingId(null);
      return;
    }
    if (!previewUrls[voiceId]) {
      setLoadingAudioId(voiceId);
      try {
        const url = await onFetchVoiceAudioUrl(voiceId);
        setPreviewUrls((prev) => ({ ...prev, [voiceId]: url }));
      } finally {
        setLoadingAudioId(null);
      }
    }
    setPlayingId(voiceId);
  };

  const beginEdit = (voice: VoiceProfile) => {
    setEditingId(voice.id);
    setEditName(voice.name);
    setEditNotes(voice.notes);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#262A33] pb-5">
        <div>
          <h1 className="text-xl font-bold text-[#F3F4F6]">Voice Library</h1>
          <p className="mt-1 text-sm text-[#9CA3AF]">
            Reference voice samples and profile details stored in <span className="font-mono text-[#E5E7EB]">Chatterbox Studio / Voices</span>.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={isLoading}
            className="inline-flex items-center gap-2 rounded-lg border border-[#262A33] bg-[#16181D] px-3.5 py-2 text-xs font-medium text-[#D1D5DB] transition-colors hover:bg-[#1D2028] disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0E0F12] transition-colors hover:bg-[#D97706] whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            {showAddForm ? 'Close Capture' : 'Add Voice Profile'}
          </button>
        </div>
      </div>

      {showAddForm && (
        <section className="rounded-xl border border-[#262A33] bg-[#16181D] p-5 space-y-4">
          <AudioRecorderBar
            label="Capture Reference Voice"
            helperText="6 to 15 seconds of clean, clear speech produces the strongest Chatterbox voice clone."
            draft={newDraft}
            onChange={setNewDraft}
            disabled={isSaving}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            <div>
              <label htmlFor="library-voice-name" className="block text-xs font-medium text-[#D1D5DB] mb-1.5">
                Voice Name
              </label>
              <input
                id="library-voice-name"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Studio Narrator"
                className="w-full rounded-lg border border-[#262A33] bg-[#0E0F12] px-3.5 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="library-voice-notes" className="block text-xs font-medium text-[#D1D5DB] mb-1.5">
                Voice Details / Notes
              </label>
              <input
                id="library-voice-notes"
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Accent, mic setup, tone, or project notes"
                className="w-full rounded-lg border border-[#262A33] bg-[#0E0F12] px-3.5 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>
          </div>

          {saveError && (
            <p className="text-xs text-[#F87171]" role="alert">
              {saveError}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#262A33]">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              disabled={isSaving}
              className="rounded-lg border border-[#262A33] px-4 py-2 text-xs font-medium text-[#D1D5DB] hover:bg-[#1D2028]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={isSaving || !newDraft || !newName.trim()}
              className="rounded-lg bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0E0F12] hover:bg-[#D97706] disabled:opacity-45"
            >
              {isSaving ? 'Uploading to Drive…' : 'Save to Google Drive'}
            </button>
          </div>
        </section>
      )}

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search voice profiles…"
          className="w-full rounded-lg border border-[#262A33] bg-[#16181D] py-2 pl-9 pr-3 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#F59E0B] focus:outline-none"
        />
      </div>

      {isLoading && voices.length === 0 ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-20 rounded-xl border border-[#262A33] bg-[#16181D] animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-[#262A33] bg-[#16181D] px-6 py-12 text-center">
          <Mic className="mx-auto h-7 w-7 text-[#6B7280]" />
          <h2 className="mt-3 text-base font-semibold text-[#F3F4F6]">
            {voices.length === 0 ? 'No voice profiles saved in Drive yet' : 'No matching voice profiles'}
          </h2>
          <p className="mt-1 text-sm text-[#9CA3AF] max-w-md mx-auto">
            {voices.length === 0
              ? 'Record a short 6–15 second clip with your microphone or upload an audio file to save your first reference voice.'
              : 'Try clearing or adjusting your search query.'}
          </p>
          {voices.length === 0 && (
            <button
              type="button"
              onClick={() => setShowAddForm(true)}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0E0F12] hover:bg-[#D97706]"
            >
              <Plus className="h-4 w-4" />
              Add First Voice Profile
            </button>
          )}
        </div>
      ) : (
        <div className="divide-y divide-[#262A33] rounded-xl border border-[#262A33] bg-[#16181D] overflow-hidden">
          {filtered.map((voice) => {
            const isActive = selectedVoiceId === voice.id;
            const isEditing = editingId === voice.id;
            const audioUrl = previewUrls[voice.id];

            return (
              <div key={voice.id} className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    {isEditing ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl">
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="rounded-lg border border-[#343946] bg-[#0E0F12] px-3 py-1.5 text-sm text-[#F3F4F6] focus:border-[#F59E0B] focus:outline-none"
                        />
                        <input
                          type="text"
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Voice notes"
                          className="rounded-lg border border-[#343946] bg-[#0E0F12] px-3 py-1.5 text-sm text-[#F3F4F6] focus:border-[#F59E0B] focus:outline-none"
                        />
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-2.5">
                          <h3 className="truncate text-sm font-semibold text-[#F3F4F6]">{voice.name}</h3>
                          {isActive && (
                            <span className="text-xs font-medium text-[#F59E0B] whitespace-nowrap shrink-0">
                              Active in Studio
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF]">
                          <span className="font-mono">{voice.fileName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{voice.sourceType === 'mic' ? 'Microphone' : 'Uploaded'}</span>
                          {voice.durationSec !== undefined && voice.durationSec > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{voice.durationSec.toFixed(1)}s</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{formatBytes(voice.sizeBytes)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{formatDate(voice.createdTime)}</span>
                        </div>
                        {voice.notes && <p className="text-xs text-[#D1D5DB] pt-0.5">{voice.notes}</p>}
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isEditing ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            if (editName.trim()) {
                              onRequestUpdateVoice(voice, editName.trim(), editNotes.trim());
                              setEditingId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#F59E0B] px-3 py-1.5 text-xs font-semibold text-[#0E0F12] hover:bg-[#D97706]"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#262A33] px-3 py-1.5 text-xs text-[#9CA3AF] hover:text-[#F3F4F6]"
                        >
                          <X className="h-3.5 w-3.5" />
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleLoadPreview(voice.id)}
                          disabled={loadingAudioId === voice.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#262A33] bg-[#0E0F12] px-3 py-1.5 text-xs font-medium text-[#F3F4F6] hover:bg-[#1D2028] disabled:opacity-45 whitespace-nowrap shrink-0"
                        >
                          {playingId === voice.id ? (
                            <Square className="h-3 w-3 text-[#F59E0B]" />
                          ) : (
                            <Play className="h-3 w-3 text-[#F59E0B]" />
                          )}
                          {loadingAudioId === voice.id
                            ? 'Loading…'
                            : playingId === voice.id
                              ? 'Hide Player'
                              : 'Preview'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectVoiceForStudio(voice.id)}
                          className="rounded-lg bg-[#F59E0B] px-3.5 py-1.5 text-xs font-semibold text-[#0E0F12] hover:bg-[#D97706] whitespace-nowrap shrink-0"
                        >
                          Use in Studio
                        </button>
                        <button
                          type="button"
                          onClick={() => beginEdit(voice)}
                          className="rounded-lg border border-[#262A33] p-1.5 text-[#9CA3AF] hover:bg-[#1D2028] hover:text-[#F3F4F6]"
                          title="Edit voice details"
                          aria-label="Edit voice details"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRequestDeleteVoice(voice)}
                          className="rounded-lg border border-[#262A33] p-1.5 text-[#9CA3AF] hover:border-[#DC2626]/50 hover:text-[#F87171]"
                          title="Delete voice from Google Drive"
                          aria-label="Delete voice from Google Drive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {playingId === voice.id && audioUrl && (
                  <div className="pt-1">
                    <audio controls autoPlay src={audioUrl} className="h-9 w-full" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
