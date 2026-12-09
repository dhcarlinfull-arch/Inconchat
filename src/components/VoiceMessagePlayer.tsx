import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { FileText, Loader2, Pause, Play, RotateCcw, RotateCw, Volume2 } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatCallDuration } from '../lib/format.ts';
import { useAuthorizedMediaUrl } from '../lib/media.ts';

interface VoiceMessagePlayerProps {
  src: string;
  messageId?: string;
  isLightBubble: boolean;
  isUnplayed?: boolean;
  onPlayed?: () => void;
}

const RATES = [1, 1.5, 2] as const;

export function VoiceMessagePlayer({
  src,
  messageId,
  isLightBubble,
  isUnplayed,
  onPlayed,
}: VoiceMessagePlayerProps) {
  const { resolvedUrl: audioSrc, failed: mediaFailed } = useAuthorizedMediaUrl(src);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rateIdx, setRateIdx] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);

  // Deterministic subtle waveform heights from src string
  const bars = useMemo(() => {
    let seed = 7;
    for (let i = 0; i < src.length; i++) {
      seed = (seed * 31 + src.charCodeAt(i)) % 997;
    }
    const list: number[] = [];
    for (let i = 0; i < 24; i++) {
      seed = (seed * 17 + 13) % 97;
      list.push(28 + (seed % 72));
    }
    return list;
  }, [src]);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setLoadError(false);
  }, [src]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = RATES[rateIdx];
  }, [rateIdx]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || loadError) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      try {
        await audio.play();
        setPlaying(true);
        onPlayed?.();
      } catch {
        setLoadError(true);
      }
    }
  };

  const handleSeek = (e: MouseEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    if (!audio || !duration || Number.isNaN(duration)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    audio.currentTime = ratio * duration;
    setCurrentTime(audio.currentTime);
  };

  const seekBy = (deltaSeconds: number) => {
    const audio = audioRef.current;
    if (!audio || loadError) return;
    const maxTime = duration > 0 && Number.isFinite(duration) ? duration : audio.duration || 0;
    const target = Math.max(0, Math.min(maxTime || Infinity, audio.currentTime + deltaSeconds));
    audio.currentTime = target;
    setCurrentTime(target);
  };

  const progress = duration > 0 && Number.isFinite(duration) ? Math.min(1, currentTime / duration) : 0;
  const activeBarCount = Math.round(progress * bars.length);

  if (loadError || mediaFailed) {
    return (
      <div className="mb-1 flex items-center gap-2 rounded-xl px-2 py-1.5 text-xs opacity-75">
        <Volume2 className="h-4 w-4 shrink-0" />
        <span>Áudio indisponível</span>
      </div>
    );
  }

  const handleTranscribe = async () => {
    if (!messageId || transcribing) return;
    if (transcript) {
      setTranscript(null);
      return;
    }
    setTranscribing(true);
    setTranscribeError(null);
    try {
      const res = await apiFetch<{ transcript: string }>('/api/audio/transcribe', {
        method: 'POST',
        body: JSON.stringify({ messageId }),
      });
      setTranscript(res.transcript);
    } catch (err) {
      setTranscribeError(err instanceof Error ? err.message : 'Transcrição indisponível.');
    } finally {
      setTranscribing(false);
    }
  };

  return (
    <div className="mb-1 min-w-[230px] max-w-[290px]">
      <div className="flex items-center gap-2 py-0.5">
        <audio
          ref={audioRef}
          src={audioSrc || undefined}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onDurationChange={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
          onError={() => setLoadError(true)}
        />

        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? 'Pausar áudio' : 'Reproduzir áudio'}
          className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 ${
            isLightBubble ? 'bg-black text-white' : 'bg-white text-black'
          }`}
        >
          {playing ? (
            <Pause className="h-4 w-4 fill-current" />
          ) : (
            <Play className="ml-0.5 h-4 w-4 fill-current" />
          )}
          {isUnplayed && !playing && (
            <span
              aria-label="Não reproduzido"
              className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border ${
                isLightBubble ? 'border-white bg-black' : 'border-black bg-white'
              }`}
            />
          )}
        </button>

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div
            role="slider"
            aria-label="Progresso do áudio"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
            tabIndex={0}
            onClick={handleSeek}
            className="flex h-6 cursor-pointer items-center gap-[2.5px]"
          >
            {bars.map((heightPct, idx) => {
              const filled = idx < activeBarCount || (playing && idx === activeBarCount);
              return (
                <span
                  key={idx}
                  style={{ height: `${heightPct}%` }}
                  className={`w-[2.5px] flex-1 rounded-full transition-colors ${
                    filled
                      ? isLightBubble
                        ? 'bg-black'
                        : 'bg-white'
                      : isLightBubble
                        ? 'bg-black/25'
                        : 'bg-white/30'
                  }`}
                />
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-1 text-[10px] opacity-85">
            <span className="font-mono-tabular">
              {formatCallDuration(Math.floor(playing || currentTime > 0 ? currentTime : duration))}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => seekBy(-10)}
                aria-label="Voltar 10 segundos"
                title="Voltar 10s"
                className={`flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                  isLightBubble ? 'bg-black/10 text-black' : 'bg-white/15 text-white'
                }`}
              >
                <RotateCcw className="h-2.5 w-2.5" />
                <span>10</span>
              </button>
              <button
                type="button"
                onClick={() => seekBy(10)}
                aria-label="Avançar 10 segundos"
                title="Avançar 10s"
                className={`flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                  isLightBubble ? 'bg-black/10 text-black' : 'bg-white/15 text-white'
                }`}
              >
                <span>10</span>
                <RotateCw className="h-2.5 w-2.5" />
              </button>
              <button
                type="button"
                onClick={() => setRateIdx((r) => (r + 1) % RATES.length)}
                aria-label="Alterar velocidade de reprodução"
                className={`font-mono-tabular rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                  isLightBubble ? 'bg-black/10 text-black' : 'bg-white/15 text-white'
                }`}
              >
                {RATES[rateIdx]}x
              </button>
              {messageId && (
                <button
                  type="button"
                  disabled={transcribing}
                  onClick={handleTranscribe}
                  aria-label="Transcrever áudio"
                  title="Transcrever áudio"
                  className={`flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                    isLightBubble ? 'bg-black/10 text-black' : 'bg-white/15 text-white'
                  }`}
                >
                  {transcribing ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <FileText className="h-2.5 w-2.5" />}
                  <span>{transcript ? 'Ocultar' : 'Texto'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {transcript && (
        <div
          className={`mt-1.5 rounded-xl px-2.5 py-2 text-xs leading-relaxed ${
            isLightBubble ? 'bg-black/[0.06] text-black' : 'bg-white/[0.12] text-white'
          }`}
        >
          {transcript}
        </div>
      )}
      {transcribeError && (
        <p className="mt-1 text-[11px] text-[#FF453A]">{transcribeError}</p>
      )}
    </div>
  );
}
