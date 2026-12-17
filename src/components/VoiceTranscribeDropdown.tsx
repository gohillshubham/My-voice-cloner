import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  FileText,
  RefreshCw,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import type { TranscriptRecord } from '../types/studio';

interface VoiceTranscribeDropdownProps {
  transcripts: TranscriptRecord[];
  isLoading: boolean;
  onRefresh: () => Promise<void>;
  onReadTranscript: (id: string) => Promise<string>;
  onLoadIntoStudio: (text: string, title: string) => void;
  onRequestDelete: (record: TranscriptRecord) => void;
}

function formatShortDate(iso: string): string {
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

export function VoiceTranscribeDropdown({
  transcripts,
  isLoading,
  onRefresh,
  onReadTranscript,
  onLoadIntoStudio,
  onRequestDelete,
}: VoiceTranscribeDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadedTextById, setLoadedTextById] = useState<Record<string, string>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
      document.addEventListener('keydown', handleEscape);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  const filtered = transcripts.filter((item) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      item.fileName.toLowerCase().includes(q) ||
      item.engine.toLowerCase().includes(q)
    );
  });

  const handleSelectItem = async (record: TranscriptRecord) => {
    if (selectedId === record.id) {
      setSelectedId(null);
      return;
    }

    setSelectedId(record.id);
    setReadError(null);

    if (loadedTextById[record.id] !== undefined) {
      return;
    }

    setLoadingId(record.id);
    try {
      const content = await onReadTranscript(record.id);
      setLoadedTextById((prev) => ({ ...prev, [record.id]: content }));
    } catch (err) {
      setReadError(err instanceof Error ? err.message : 'Unable to read transcript from Google Drive.');
    } finally {
      setLoadingId(null);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
  };

  const handleDownloadTxt = (record: TranscriptRecord, text: string) => {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = record.fileName.endsWith('.txt') ? record.fileName : `${record.fileName}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
          isOpen
            ? 'border-[#F59E0B] bg-[#F59E0B]/10 text-[#F59E0B]'
            : 'border-[#262A33] bg-[#16181D] text-[#F3F4F6] hover:border-[#343946] hover:bg-[#1D2028]'
        }`}
      >
        <FileText className="h-3.5 w-3.5 text-[#F59E0B]" />
        <span>Voice Transcribe</span>
        <span className="font-mono text-[11px] text-[#9CA3AF] tabular-nums">({transcripts.length})</span>
        <ChevronDown className={`h-3.5 w-3.5 text-[#9CA3AF] transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-[380px] sm:w-[440px] max-w-[92vw] rounded-xl border border-[#262A33] bg-[#16181D] shadow-2xl z-40 overflow-hidden"
        >
          <div className="border-b border-[#262A33] px-4 py-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[#F3F4F6]">Voice Transcribe Archive</p>
              <p className="text-xs text-[#9CA3AF]">
                Stored in Drive · Chatterbox Studio / Transcripts
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={isLoading}
              className="rounded-md p-1.5 text-[#9CA3AF] transition-colors hover:bg-[#1D2028] hover:text-[#F3F4F6] disabled:opacity-40"
              title="Refresh transcripts from Google Drive"
              aria-label="Refresh transcripts from Google Drive"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="border-b border-[#262A33] px-3 py-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter saved transcripts…"
                className="w-full rounded-lg border border-[#262A33] bg-[#0E0F12] py-1.5 pl-8 pr-3 text-xs text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-[420px] overflow-y-auto divide-y divide-[#262A33]">
            {isLoading && transcripts.length === 0 ? (
              <div className="p-4 space-y-3">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="h-12 rounded-lg bg-[#1D2028] animate-pulse" />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <FileText className="mx-auto h-6 w-6 text-[#6B7280]" />
                <p className="mt-2 text-sm font-medium text-[#F3F4F6]">
                  {transcripts.length === 0 ? 'No saved transcripts yet' : 'No matching transcripts'}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#9CA3AF]">
                  {transcripts.length === 0
                    ? 'Speak into the mic in Speak & Transcribe or Voice-to-Voice mode—every saved transcript appears exclusively in this menu.'
                    : 'Try a different search keyword.'}
                </p>
              </div>
            ) : (
              filtered.map((record) => {
                const isExpanded = selectedId === record.id;
                const text = loadedTextById[record.id];
                const isReading = loadingId === record.id;

                return (
                  <div key={record.id} className="bg-[#16181D]">
                    <button
                      type="button"
                      onClick={() => void handleSelectItem(record)}
                      className="w-full px-4 py-3 text-left transition-colors hover:bg-[#1D2028] flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[#F3F4F6]">{record.title}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#9CA3AF]">
                          <span className="font-mono tabular-nums">{formatShortDate(record.createdTime)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{record.engine}</span>
                          {record.language && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{record.language}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <ChevronDown
                        className={`mt-1 h-4 w-4 shrink-0 text-[#6B7280] transition-transform ${
                          isExpanded ? 'rotate-180 text-[#F59E0B]' : ''
                        }`}
                      />
                    </button>

                    {isExpanded && (
                      <div className="border-t border-[#262A33] bg-[#0E0F12] px-4 py-3 space-y-3">
                        {isReading ? (
                          <div className="space-y-2 py-2">
                            <div className="h-3 w-full rounded bg-[#1D2028] animate-pulse" />
                            <div className="h-3 w-4/5 rounded bg-[#1D2028] animate-pulse" />
                          </div>
                        ) : readError ? (
                          <p className="text-xs text-[#F87171]">{readError}</p>
                        ) : (
                          <>
                            <p className="max-h-40 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-[#E5E7EB]">
                              {text || '(Empty transcript file)'}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#262A33]">
                              <button
                                type="button"
                                onClick={() => {
                                  if (text) {
                                    onLoadIntoStudio(text, record.title);
                                    setIsOpen(false);
                                  }
                                }}
                                disabled={!text}
                                className="inline-flex items-center gap-1.5 rounded-md bg-[#F59E0B] px-3 py-1.5 text-xs font-semibold text-[#0E0F12] transition-colors hover:bg-[#D97706] disabled:opacity-40 whitespace-nowrap shrink-0"
                              >
                                <Send className="h-3 w-3" />
                                Load into Studio
                              </button>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => text && void handleCopy(record.id, text)}
                                  disabled={!text}
                                  className="inline-flex items-center gap-1 rounded-md border border-[#262A33] px-2.5 py-1.5 text-xs text-[#D1D5DB] transition-colors hover:bg-[#1D2028] disabled:opacity-40"
                                  title="Copy transcript text"
                                >
                                  {copiedId === record.id ? (
                                    <Check className="h-3 w-3 text-[#22C55E]" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                  <span>{copiedId === record.id ? 'Copied' : 'Copy'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => text && handleDownloadTxt(record, text)}
                                  disabled={!text}
                                  className="rounded-md border border-[#262A33] p-1.5 text-[#D1D5DB] transition-colors hover:bg-[#1D2028] disabled:opacity-40"
                                  title="Download .txt file"
                                  aria-label="Download transcript file"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onRequestDelete(record)}
                                  className="rounded-md border border-[#262A33] p-1.5 text-[#9CA3AF] transition-colors hover:border-[#DC2626]/50 hover:text-[#F87171]"
                                  title="Delete transcript from Google Drive"
                                  aria-label="Delete transcript from Google Drive"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
