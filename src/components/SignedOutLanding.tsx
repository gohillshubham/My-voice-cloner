import { useState } from 'react';
import { HardDrive, Mic, Radio } from 'lucide-react';
import { isFirebaseOAuthConfigured } from '../services/firebaseAuth';

interface SignedOutLandingProps {
  onSignIn: () => void;
  onContinueWithColabDrive: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

const HERO_IMAGE_PATH = '/src/assets/images/studio_console_backdrop_1797481816777.jpg';

export function SignedOutLanding({
  onSignIn,
  onContinueWithColabDrive,
  isSigningIn,
  notice,
}: SignedOutLandingProps) {
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <div className="min-h-screen bg-[#0E0F12] text-[#F3F4F6] flex flex-col">
      <header className="border-b border-[#262A33] px-6 py-4 flex items-center justify-between gap-8">
        <span className="font-display text-lg font-bold tracking-tight text-[#F3F4F6] whitespace-nowrap shrink-0">
          Chatterbox Voice Studio
        </span>
        <div className="hidden md:flex items-center gap-6 text-sm text-[#9CA3AF]">
          <span className="whitespace-nowrap shrink-0">Zero-Shot Cloning</span>
          <span aria-hidden="true" className="text-[#343946]">·</span>
          <span className="whitespace-nowrap shrink-0">Voice-to-Voice</span>
          <span aria-hidden="true" className="text-[#343946]">·</span>
          <span className="whitespace-nowrap shrink-0">Faster-Whisper</span>
        </div>
        <button
          type="button"
          onClick={onContinueWithColabDrive}
          className="rounded-lg bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#0E0F12] transition-colors hover:bg-[#D97706] whitespace-nowrap shrink-0"
        >
          Open Studio (Free)
        </button>
      </header>

      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
        <section className="lg:col-span-6 flex flex-col justify-between gap-8">
          <div className="space-y-5">
            <p className="text-xs font-medium text-[#F59E0B] tracking-wide">
              Open-source Chatterbox &amp; Faster-Whisper · 5 TB Google Drive Storage
            </p>
            <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-bold leading-[1.12] tracking-tight text-[#F3F4F6]">
              Clone any voice and store every studio file in your Google Drive.
            </h1>
            <p className="text-[15px] leading-relaxed text-[#9CA3AF] max-w-xl">
              Use your Google Drive directly through Colab&apos;s native Drive mount—<span className="text-[#F3F4F6] font-medium">100% free with zero Google Cloud payment or billing setup</span>. Your reference voices, cloned outputs, and private voice transcripts save straight into <span className="font-mono text-[#F3F4F6]">My Drive / Chatterbox Studio</span>.
            </p>
          </div>

          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onContinueWithColabDrive}
                className="inline-flex h-[44px] items-center justify-center gap-2 rounded-lg bg-[#F59E0B] px-5 text-sm font-semibold text-[#0E0F12] transition-colors hover:bg-[#D97706] whitespace-nowrap shrink-0"
              >
                <HardDrive className="h-4 w-4" />
                Use Free Colab-Mounted Drive
              </button>

              {isFirebaseOAuthConfigured && (
                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={isSigningIn}
                  className="gsi-material-button"
                >
                  <div className="gsi-material-button-content-wrapper">
                    <div className="gsi-material-button-icon">
                      <svg
                        version="1.1"
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 48 48"
                        style={{ display: 'block' }}
                      >
                        <path
                          fill="#EA4335"
                          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                        />
                        <path
                          fill="#4285F4"
                          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                        />
                        <path
                          fill="#34A853"
                          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                        />
                        <path fill="none" d="M0 0h48v48H0z" />
                      </svg>
                    </div>
                    <span className="gsi-material-button-contents">
                      {isSigningIn ? 'Signing in…' : 'Sign in with Google'}
                    </span>
                  </div>
                </button>
              )}
            </div>
            <p className="text-xs text-[#9CA3AF]">
              Recommended: <span className="text-[#E5E7EB]">Free Colab-Mounted Drive</span> accesses your 5 TB Drive through Google Colab with no Google Cloud API billing setup required.
            </p>

            {notice && (
              <div
                role="alert"
                className="rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/10 px-4 py-3 text-sm text-[#FCA5A5]"
              >
                {notice}
              </div>
            )}
          </div>

          <div className="border-t border-[#262A33] pt-6 grid grid-cols-1 sm:grid-cols-3 gap-6">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F4F6]">
                <HardDrive className="h-4 w-4 text-[#F59E0B]" />
                <span>Drive Subfolders</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#9CA3AF]">
                Automatically organizes Voices, Outputs, and Transcripts inside your Drive.
              </p>
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F4F6]">
                <Mic className="h-4 w-4 text-[#F59E0B]" />
                <span>Speak or Type</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#9CA3AF]">
                Text-to-speech cloning, voice-to-voice conversion, and open-source Whisper transcription.
              </p>
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F4F6]">
                <Radio className="h-4 w-4 text-[#F59E0B]" />
                <span>Free Colab GPU</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#9CA3AF]">
                Includes a one-click Colab notebook with Cloudflare Tunnel and zero API billing.
              </p>
            </div>
          </div>
        </section>

        <section className="lg:col-span-6 relative overflow-hidden rounded-xl border border-[#262A33] bg-[#16181D] min-h-[340px]">
          {!imageFailed ? (
            <img
              src={HERO_IMAGE_PATH}
              alt="Dark pro-audio mastering console with studio condenser microphone and warm amber VU meters"
              referrerPolicy="no-referrer"
              onError={() => setImageFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-[#16181D] via-[#1D2028] to-[#0E0F12] flex items-center justify-center p-8">
              <div className="text-center space-y-2">
                <Mic className="h-10 w-10 text-[#F59E0B] mx-auto" />
                <p className="text-sm font-medium text-[#F3F4F6]">Chatterbox Voice Studio</p>
              </div>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0E0F12]/90 via-[#0E0F12]/30 to-transparent" />
          <div className="absolute bottom-0 left-0 right-0 p-6">
            <p className="font-mono text-xs text-[#F59E0B] tabular-nums">
              resemble-ai/chatterbox · faster-whisper · 24 kHz WAV
            </p>
            <p className="mt-1.5 text-sm text-[#E5E7EB]">
              Sign in with Google to open your studio console, download the Colab GPU notebook, and start cloning voices.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
