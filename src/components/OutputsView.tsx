import { useState } from 'react';
import { AudioLines, Download, Play, RefreshCw, Search, Square, Trash2 } from 'lucide-react';
import { formatBytes } from '../services/googleDrive';
import type { GeneratedOutput, GenerationMode } from '../types/studio';

interface OutputsViewProps {
  outputs: GeneratedOutput[];
  isLoading: boolean;
  onRefresh: () => Promise<void>;
  onFetchOutputAudioUrl: (fileId: string) => Promise<string>;
  onRequestDeleteOutput: (output: GeneratedOutput) => void;
  onGoToStudio: () => void;
}

const MODE_LABELS: Record<GenerationMode, string> = {
  tts: 'Text Cloning',
  transcribe: 'Speak & Transcribe',
  vc: 'Voice-to-Voice',
};

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function OutputsView({
  outputs,
  isLoading,
  onRefresh,
  onFetchOutputAudioUrl,
  onRequestDeleteOutput,
  onGoToStudio,
}: OutputsViewProps) {
  const [query, setQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | GenerationMode>('all');
  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filtered = outputs.filter((item) => {
    if (modeFilter !== 'all' && item.mode !== modeFilter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.targetVoiceName.toLowerCase().includes(q) ||
      item.fileName.toLowerCase().includes(q)
    );
  });

  const handleTogglePlay = async (item: GeneratedOutput) => {
    if (expandedId === item.id) {
      setExpandedId(null);
      return;
    }
    if (!audioUrls[item.id]) {
      setLoadingId(item.id);
      try {
        const url = await onFetchOutputAudioUrl(item.id);
        setAudioUrls((prev) => ({ ...prev, [item.id]: url }));
      } finally {
        setLoadingId(null);
      }
    }
    setExpandedId(item.id);
  };

  const handleDownload = async (item: GeneratedOutput) => {
    let url = audioUrls[item.id];
    if (!url) {
      setLoadingId(item.id);
      try {
        url = await onFetchOutputAudioUrl(item.id);
        setAudioUrls((prev) => ({ ...prev, [item.id]: url }));
      } finally {
        setLoadingId(null);
      }
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = item.fileName.endsWith('.wav') ? item.fileName : `${item.fileName}.wav`;
    a.click();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#262A33] pb-5">
        <div>
          <h1 className="text-xl font-bold text-[#F3F4F6]">Generated Outputs</h1>
          <p className="mt-1 text-sm text-[#9CA3AF]">
            Cloned audio recordings saved in <span className="font-mono text-[#E5E7EB]">Chatterbox Studio / Outputs</span>.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={isLoading}
          className="inline-flex items-center gap-2 rounded-lg border border-[#262A33] bg-[#16181D] px-3.5 py-2 text-xs font-medium text-[#D1D5DB] transition-colors hover:bg-[#1D2028] disabled:opacity-40 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by voice or clip title…"
            className="w-full rounded-lg border border-[#262A33] bg-[#16181D] py-2 pl-9 pr-3 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#F59E0B] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-[#262A33] bg-[#16181D] p-1 self-start">
          {(['all', 'tts', 'transcribe', 'vc'] as const).map((filterKey) => (
            <button
              key={filterKey}
              type="button"
              onClick={() => setModeFilter(filterKey)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                modeFilter === filterKey
                  ? 'bg-[#1D2028] text-[#F59E0B]'
                  : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
              }`}
            >
              {filterKey === 'all' ? 'All' : MODE_LABELS[filterKey]}
            </button>
          ))}
        </div>
      </div>

      {isLoading && outputs.length === 0 ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-20 rounded-xl border border-[#262A33] bg-[#16181D] animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-[#262A33] bg-[#16181D] px-6 py-12 text-center">
          <AudioLines className="mx-auto h-7 w-7 text-[#6B7280]" />
          <h2 className="mt-3 text-base font-semibold text-[#F3F4F6]">
            {outputs.length === 0 ? 'No generated clips yet' : 'No clips match your filter'}
          </h2>
          <p className="mt-1 text-sm text-[#9CA3AF] max-w-md mx-auto">
            {outputs.length === 0
              ? 'Synthesize speech or run voice-to-voice conversion in Studio Console—every output .wav is saved automatically to your Google Drive.'
              : 'Try switching the mode filter or search text.'}
          </p>
          {outputs.length === 0 && (
            <button
              type="button"
              onClick={onGoToStudio}
              className="mt-5 rounded-lg bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0E0F12] hover:bg-[#D97706]"
            >
              Open Studio Console
            </button>
          )}
        </div>
      ) : (
        <div className="divide-y divide-[#262A33] rounded-xl border border-[#262A33] bg-[#16181D] overflow-hidden">
          {filtered.map((item) => {
            const isExpanded = expandedId === item.id;
            const audioUrl = audioUrls[item.id];
            const isFetching = loadingId === item.id;

            return (
              <div key={item.id} className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <h3 className="truncate text-sm font-semibold text-[#F3F4F6]">{item.name}</h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF]">
                      <span className="text-[#E5E7EB]">{item.targetVoiceName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{MODE_LABELS[item.mode]}</span>
                      {item.exaggeration !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            Exag {item.exaggeration.toFixed(2)} / CFG {(item.cfgWeight ?? 0.5).toFixed(2)}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatBytes(item.sizeBytes)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatDateTime(item.createdTime)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleTogglePlay(item)}
                      disabled={isFetching}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#262A33] bg-[#0E0F12] px-3.5 py-1.5 text-xs font-medium text-[#F3F4F6] hover:bg-[#1D2028] disabled:opacity-45 whitespace-nowrap shrink-0"
                    >
                      {isExpanded ? (
                        <Square className="h-3 w-3 text-[#F59E0B]" />
                      ) : (
                        <Play className="h-3 w-3 text-[#F59E0B]" />
                      )}
                      {isFetching ? 'Loading…' : isExpanded ? 'Close' : 'Play'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownload(item)}
                      disabled={isFetching}
                      className="rounded-lg border border-[#262A33] p-1.5 text-[#D1D5DB] hover:bg-[#1D2028] disabled:opacity-45"
                      title="Download .wav"
                      aria-label="Download audio file"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRequestDeleteOutput(item)}
                      className="rounded-lg border border-[#262A33] p-1.5 text-[#9CA3AF] hover:border-[#DC2626]/50 hover:text-[#F87171]"
                      title="Delete output from Google Drive"
                      aria-label="Delete output from Google Drive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {isExpanded && audioUrl && (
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
