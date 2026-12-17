import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  PlugZap,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import {
  buildAllInOneColabCell,
  buildAllInOneColabCellAsync,
  buildColabNotebookJson,
  buildColabPythonScript,
} from '../services/colabNotebook';
import type { ColabHealthStatus } from '../types/studio';

interface ColabSetupViewProps {
  colabUrl: string;
  onChangeColabUrl: (url: string) => void;
  health: ColabHealthStatus | null;
  isCheckingHealth: boolean;
  healthError: string | null;
  onTestConnection: () => Promise<void>;
}

export function ColabSetupView({
  colabUrl,
  onChangeColabUrl,
  health,
  isCheckingHealth,
  healthError,
  onTestConnection,
}: ColabSetupViewProps) {
  const [whisperModel, setWhisperModel] = useState<'base' | 'small' | 'medium'>('small');
  const [copiedCell, setCopiedCell] = useState(false);
  const [showScriptPreview, setShowScriptPreview] = useState(false);
  const [compactAllInOneScript, setCompactAllInOneScript] = useState<string>(() =>
    buildAllInOneColabCell({ whisperModel: 'small' })
  );

  useEffect(() => {
    let cancelled = false;
    void buildAllInOneColabCellAsync({ whisperModel }).then((script) => {
      if (!cancelled) setCompactAllInOneScript(script);
    });
    return () => {
      cancelled = true;
    };
  }, [whisperModel]);

  const handleDownloadNotebook = () => {
    const json = buildColabNotebookJson({ whisperModel });
    const blob = new Blob([json], { type: 'application/x-ipynb+json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Chatterbox_Voice_Studio_GPU.ipynb';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyAllInOne = async () => {
    const script = compactAllInOneScript;
    try {
      await navigator.clipboard.writeText(script);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = script;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedCell(true);
    setTimeout(() => setCopiedCell(false), 2000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#262A33] pb-5">
        <div>
          <h1 className="text-xl font-bold text-[#F3F4F6]">Google Colab GPU Backend</h1>
          <p className="mt-1 text-sm text-[#9CA3AF]">
            Run <span className="font-mono text-[#F3F4F6]">resemble-ai/chatterbox</span> and open-source{' '}
            <span className="font-mono text-[#F3F4F6]">faster-whisper</span> for free on a Colab T4 GPU with weights cached in your Google Drive.
          </p>
        </div>
        <a
          href="https://colab.research.google.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 rounded-lg border border-[#262A33] bg-[#16181D] px-4 py-2 text-xs font-medium text-[#F3F4F6] transition-colors hover:border-[#343946] hover:bg-[#1D2028] whitespace-nowrap shrink-0"
        >
          Open Google Colab
          <ExternalLink className="h-3.5 w-3.5 text-[#9CA3AF]" />
        </a>
      </div>

      {/* Live Tunnel Connection Card */}
      <section className="rounded-xl border border-[#262A33] bg-[#16181D] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#F3F4F6]">1. Connect Live Cloudflare Tunnel URL</h2>
            <p className="mt-0.5 text-xs text-[#9CA3AF]">
              Paste the <span className="font-mono text-[#E5E7EB]">https://*.trycloudflare.com</span> URL printed by Cell 4 in Colab.
            </p>
          </div>
          {health?.ok ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#22C55E]">
              <CheckCircle2 className="h-4 w-4" />
              Connected · {health.gpuName || health.device}
            </span>
          ) : (
            <span className="text-xs font-medium text-[#D97706]">Colab Standby · Not Connected</span>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onTestConnection();
          }}
          className="flex flex-col sm:flex-row gap-3"
        >
          <input
            type="url"
            value={colabUrl}
            onChange={(e) => onChangeColabUrl(e.target.value)}
            placeholder="https://your-session-name.trycloudflare.com"
            className="flex-1 rounded-lg border border-[#262A33] bg-[#0E0F12] px-3.5 py-2.5 font-mono text-xs text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#F59E0B] focus:outline-none"
          />
          <button
            type="submit"
            disabled={isCheckingHealth || !colabUrl.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#F59E0B] px-5 py-2.5 text-xs font-semibold text-[#0E0F12] transition-colors hover:bg-[#D97706] disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            {isCheckingHealth ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PlugZap className="h-3.5 w-3.5" />
            )}
            {isCheckingHealth ? 'Checking GPU…' : 'Test & Connect'}
          </button>
        </form>

        {healthError && (
          <div
            role="alert"
            className="rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/10 px-4 py-3 text-xs text-[#FCA5A5]"
          >
            {healthError}
          </div>
        )}

        {health?.ok && (
          <div className="space-y-3 border-t border-[#262A33] pt-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <p className="text-[11px] text-[#9CA3AF]">Compute Device</p>
                <p className="mt-1 font-mono text-xs font-medium text-[#F3F4F6] truncate">
                  {health.gpuName || health.device}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#9CA3AF]">Chatterbox Models</p>
                <p className="mt-1 font-mono text-xs font-medium text-[#F3F4F6]">
                  TTS {health.ttsLoaded ? 'Ready' : 'Loading…'} · VC {health.vcLoaded ? 'Ready' : 'On Demand'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#9CA3AF]">Faster-Whisper</p>
                <p className="mt-1 font-mono text-xs font-medium text-[#F3F4F6]">
                  {health.whisperModel || 'small'} · {health.whisperLoaded ? 'Ready' : 'Loading…'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#9CA3AF]">Colab Drive Mount</p>
                <p className="mt-1 font-mono text-xs font-medium text-[#F3F4F6]">
                  {health.driveMounted ? 'Mounted' : 'Local Only'} · {(health.sampleRate || 24000) / 1000} kHz
                </p>
              </div>
            </div>
            {health.statusMessage && (
              <p className="text-xs text-[#9CA3AF]">{health.statusMessage}</p>
            )}
            {health.device === 'cpu' && (
              <div
                role="alert"
                className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3.5 py-2.5 text-xs text-[#FDE68A]"
              >
                {health.nvidiaGpuDetected ? (
                  <>
                    An NVIDIA GPU is attached, but PyTorch fell back to CPU. Run{' '}
                    <span className="font-mono text-white">Runtime → Disconnect and delete runtime</span> and re-run the updated notebook (which locks Colab&apos;s CUDA PyTorch).
                  </>
                ) : (
                  <>
                    No NVIDIA GPU is attached to this Colab runtime. In Colab, open{' '}
                    <span className="font-semibold">Runtime → Change runtime type → T4 GPU → Save</span>, then re-run all 4 cells.
                  </>
                )}
              </div>
            )}
            {health.loadError && (
              <div
                role="alert"
                className="rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]"
              >
                {health.loadError}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Notebook Generator Card */}
      <section className="rounded-xl border border-[#262A33] bg-[#16181D] p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#F3F4F6]">2. Download Ready-to-Run Colab Notebook</h2>
            <p className="mt-0.5 text-xs text-[#9CA3AF]">
              Mounts <span className="font-mono text-[#E5E7EB]">/content/drive/MyDrive/Chatterbox Studio</span>, clones{' '}
              <span className="font-mono text-[#E5E7EB]">resemble-ai/chatterbox</span>, caches model weights, and starts a free Cloudflare Tunnel.
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-[#0E0F12] p-1 border border-[#262A33] self-start">
            {(['base', 'small', 'medium'] as const).map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => setWhisperModel(size)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  whisperModel === size
                    ? 'bg-[#1D2028] text-[#F59E0B]'
                    : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                }`}
              >
                Whisper {size}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleDownloadNotebook}
            className="inline-flex items-center gap-2 rounded-lg bg-[#F59E0B] px-4 py-2.5 text-xs font-semibold text-[#0E0F12] transition-colors hover:bg-[#D97706] whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" />
            Download .ipynb Notebook
          </button>

          <button
            type="button"
            onClick={() => void handleCopyAllInOne()}
            className="inline-flex items-center gap-2 rounded-lg border border-[#262A33] bg-[#1D2028] px-4 py-2.5 text-xs font-medium text-[#F3F4F6] transition-colors hover:border-[#343946] whitespace-nowrap shrink-0"
          >
            {copiedCell ? <Check className="h-4 w-4 text-[#22C55E]" /> : <Copy className="h-4 w-4" />}
            {copiedCell ? 'Copied Single-Cell Script' : 'Copy All-in-One Colab Script'}
          </button>

          <button
            type="button"
            onClick={() => setShowScriptPreview((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg border border-[#262A33] bg-transparent px-3.5 py-2.5 text-xs font-medium text-[#9CA3AF] transition-colors hover:text-[#F3F4F6] whitespace-nowrap shrink-0"
          >
            <Terminal className="h-3.5 w-3.5" />
            {showScriptPreview ? 'Hide Server Code' : 'Inspect FastAPI Server Code'}
          </button>
        </div>

        <ol className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-[#262A33] pt-5 text-xs text-[#9CA3AF]">
          <li className="space-y-1">
            <p className="font-semibold text-[#F3F4F6]">01. Upload &amp; Select T4 GPU</p>
            <p className="leading-relaxed">
              Upload <span className="font-mono text-[#E5E7EB]">Chatterbox_Voice_Studio_GPU.ipynb</span> to Google Colab and choose <span className="text-[#E5E7EB]">Runtime → Change runtime type → T4 GPU</span>.
            </p>
          </li>
          <li className="space-y-1">
            <p className="font-semibold text-[#F3F4F6]">02. Run All Cells</p>
            <p className="leading-relaxed">
              Approve Google Drive mount in Colab. First run clones Chatterbox and caches weights onto your 5 TB Drive; restarts load much faster.
            </p>
          </li>
          <li className="space-y-1">
            <p className="font-semibold text-[#F3F4F6]">03. Paste Tunnel URL Above</p>
            <p className="leading-relaxed">
              Copy the <span className="font-mono text-[#E5E7EB]">trycloudflare.com</span> address from Cell 4 output and click <span className="text-[#E5E7EB]">Test &amp; Connect</span>.
            </p>
          </li>
        </ol>

        {showScriptPreview && (
          <div className="rounded-lg border border-[#262A33] bg-[#0E0F12] p-4 overflow-x-auto max-h-80">
            <pre className="font-mono text-[11px] leading-relaxed text-[#D1D5DB]">
              {buildColabPythonScript({ whisperModel })}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
