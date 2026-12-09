import { useEffect, useRef, useState } from 'react';
import { Crown, Lock, Mic, MicOff, MonitorOff, MonitorUp, Phone, PhoneOff, RefreshCw, Video, VideoOff, X } from 'lucide-react';
import { formatCallDuration } from '../lib/format.ts';
import type { ActiveCallState, ScreenShareQuality } from '../types.ts';
import { Avatar } from './Avatar.tsx';

interface CallOverlayProps {
  call: ActiveCallState;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  micMuted: boolean;
  cameraOff: boolean;
  isScreenSharing?: boolean;
  screenShareQuality?: ScreenShareQuality;
  onAccept: () => void;
  onDecline: () => void;
  onHangup: () => void;
  onDismiss: () => void;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onSwitchCamera?: () => void;
  onToggleScreenShare?: (quality?: ScreenShareQuality) => Promise<{ ok: boolean; requiresPro?: boolean }> | void;
  onChangeScreenShareQuality?: (quality: ScreenShareQuality) => Promise<{ ok: boolean; requiresPro?: boolean }> | void;
}

const QUALITY_OPTIONS: Array<{ id: ScreenShareQuality; label: string; isPro?: boolean }> = [
  { id: '480p', label: '480p' },
  { id: '720p', label: '720p' },
  { id: '1080p', label: '1080p' },
  { id: '4k', label: '4K', isPro: true },
];

export function CallOverlay({
  call,
  localStream,
  remoteStream,
  micMuted,
  cameraOff,
  isScreenSharing = false,
  screenShareQuality = '720p',
  onAccept,
  onDecline,
  onHangup,
  onDismiss,
  onToggleMic,
  onToggleCamera,
  onSwitchCamera,
  onToggleScreenShare,
  onChangeScreenShareQuality,
}: CallOverlayProps) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [proPromptOpen, setProPromptOpen] = useState(false);

  const hasRemoteVideo = Boolean(remoteStream?.getVideoTracks().some((t) => t.readyState === 'live'));
  const hasLocalVideo = Boolean(localStream?.getVideoTracks().some((t) => t.readyState === 'live'));
  const supportsDisplayMedia =
    typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, hasLocalVideo]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
    if (remoteAudioRef.current && remoteStream) {
      remoteAudioRef.current.srcObject = remoteStream;
    }
  }, [remoteStream, hasRemoteVideo]);

  useEffect(() => {
    if (call.status !== 'connected' || !call.connectedAt) {
      setElapsed(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsed(Math.max(0, Math.floor((Date.now() - call.connectedAt!) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [call.status, call.connectedAt]);

  const handleSelectQuality = async (q: ScreenShareQuality) => {
    if (q === '4k') {
      setProPromptOpen(true);
      return;
    }
    if (onChangeScreenShareQuality) {
      const res = await onChangeScreenShareQuality(q);
      if (res && res.requiresPro) {
        setProPromptOpen(true);
      }
    }
  };

  const handleToggleScreen = async () => {
    if (!onToggleScreenShare) return;
    if (screenShareQuality === '4k' && !isScreenSharing) {
      setProPromptOpen(true);
      return;
    }
    const res = await onToggleScreenShare(screenShareQuality);
    if (res && res.requiresPro) {
      setProPromptOpen(true);
    }
  };

  const statusText =
    call.status === 'ringing'
      ? call.direction === 'incoming'
        ? call.type === 'video'
          ? 'Chamada de vídeo recebida'
          : 'Chamada de voz recebida'
        : 'Chamando...'
      : call.status === 'connecting'
        ? 'Estabelecendo WebRTC...'
        : call.status === 'reconnecting'
          ? 'Reconectando...'
          : call.status === 'connected'
            ? formatCallDuration(elapsed)
            : call.status === 'failed'
              ? 'Chamada não concluída'
              : 'Chamada encerrada';

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-between bg-black text-white">
      <audio ref={remoteAudioRef} autoPlay playsInline />

      {hasRemoteVideo && remoteStream && (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className="absolute inset-0 h-full w-full bg-black object-contain sm:object-cover"
        />
      )}

      {hasLocalVideo && localStream && (
        <video
          ref={localVideoRef}
          autoPlay
          muted
          playsInline
          className="pt-safe absolute right-4 top-14 z-20 h-32 w-24 rounded-2xl border border-white/20 bg-[#101010] object-cover shadow-2xl"
        />
      )}

      <div className="pt-safe relative z-10 flex flex-col items-center px-6 pt-10 text-center">
        {!hasRemoteVideo && <Avatar src={call.peer.avatarUrl} name={call.peer.displayName} size="xl" />}
        <h2 className="mt-4 font-display text-xl font-bold drop-shadow">{call.peer.displayName}</h2>
        <p className="font-mono-tabular mt-1 text-xs text-white/80 drop-shadow">{statusText}</p>
        {isScreenSharing && (
          <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold backdrop-blur-md">
            <MonitorUp className="h-3.5 w-3.5" />
            <span>Transmitindo tela · {screenShareQuality.toUpperCase()}</span>
          </div>
        )}
        {call.errorMessage && (
          <div className="mt-3 max-w-sm rounded-2xl border border-[#FF453A]/30 bg-[#1C1C1E] px-4 py-2.5 text-xs leading-relaxed text-[#FF6961]">
            {call.errorMessage}
          </div>
        )}
      </div>

      <div className="pb-safe relative z-10 space-y-2.5 px-5 pb-8">
        {supportsDisplayMedia && (call.status === 'connected' || call.status === 'connecting') && (
          <div className="mx-auto flex max-w-sm items-center justify-center gap-1.5 rounded-2xl border border-white/[0.08] bg-[#101010]/85 px-3 py-2 backdrop-blur-xl">
            <span className="mr-1 text-[11px] font-medium text-white/60">Tela:</span>
            {QUALITY_OPTIONS.map((opt) => {
              const selected = !opt.isPro && screenShareQuality === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void handleSelectQuality(opt.id)}
                  className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    opt.isPro
                      ? 'border border-amber-400/35 bg-amber-400/10 text-amber-300 hover:bg-amber-400/20'
                      : selected
                        ? 'bg-white text-black'
                        : 'bg-[#2C2C2E] text-white/85 hover:bg-[#3A3A3C]'
                  }`}
                >
                  {opt.isPro && <Lock className="h-2.5 w-2.5" />}
                  <span>{opt.label}</span>
                  {opt.isPro && <span className="text-[9px] uppercase opacity-90">Pro</span>}
                </button>
              );
            })}
          </div>
        )}

        {call.status === 'failed' ? (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={onDismiss}
              className="flex min-h-[44px] items-center gap-2 rounded-full bg-[#1C1C1E] px-6 py-2.5 text-sm font-medium text-white"
            >
              <X className="h-4 w-4" />
              <span>Fechar</span>
            </button>
          </div>
        ) : call.status === 'ringing' && call.direction === 'incoming' ? (
          <div className="mx-auto flex max-w-xs items-center justify-around">
            <button
              type="button"
              onClick={onDecline}
              aria-label="Recusar chamada"
              className="flex h-14 w-14 items-center justify-center rounded-full bg-[#FF453A] text-white shadow-lg"
            >
              <PhoneOff className="h-6 w-6" />
            </button>
            <button
              type="button"
              onClick={onAccept}
              aria-label="Atender chamada"
              className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-black shadow-lg"
            >
              <Phone className="h-6 w-6" />
            </button>
          </div>
        ) : (
          <div className="mx-auto flex max-w-md flex-wrap items-center justify-center gap-3 rounded-3xl border border-white/[0.08] bg-[#101010]/85 px-4 py-3.5 backdrop-blur-xl">
            <button
              type="button"
              onClick={onToggleMic}
              aria-label={micMuted ? 'Ativar microfone' : 'Silenciar microfone'}
              className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
                micMuted ? 'bg-white text-black' : 'bg-[#2C2C2E] text-white'
              }`}
            >
              {micMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>

            {call.type === 'video' && !isScreenSharing && (
              <>
                <button
                  type="button"
                  onClick={onToggleCamera}
                  aria-label={cameraOff ? 'Ligar câmera' : 'Desligar câmera'}
                  className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
                    cameraOff ? 'bg-white text-black' : 'bg-[#2C2C2E] text-white'
                  }`}
                >
                  {cameraOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
                </button>
                {onSwitchCamera && (
                  <button
                    type="button"
                    onClick={onSwitchCamera}
                    aria-label="Alternar câmera"
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-[#2C2C2E] text-white transition-colors hover:bg-[#3A3A3C]"
                  >
                    <RefreshCw className="h-5 w-5" />
                  </button>
                )}
              </>
            )}

            {onToggleScreenShare && supportsDisplayMedia && (call.status === 'connected' || call.status === 'connecting') && (
              <button
                type="button"
                onClick={() => void handleToggleScreen()}
                aria-label={isScreenSharing ? 'Parar transmissão de tela' : 'Transmitir tela'}
                title={isScreenSharing ? 'Parar tela' : `Transmitir tela (${screenShareQuality.toUpperCase()})`}
                className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
                  isScreenSharing ? 'bg-white text-black' : 'bg-[#2C2C2E] text-white hover:bg-[#3A3A3C]'
                }`}
              >
                {isScreenSharing ? <MonitorOff className="h-5 w-5" /> : <MonitorUp className="h-5 w-5" />}
              </button>
            )}

            <button
              type="button"
              onClick={onHangup}
              aria-label="Encerrar chamada"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[#FF453A] text-white"
            >
              <PhoneOff className="h-5 w-5" />
            </button>
          </div>
        )}
      </div>

      {proPromptOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-5 backdrop-blur-sm"
          onClick={() => setProPromptOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-3xl border border-white/15 bg-[#1C1C1E] p-5 text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-300">
              <Crown className="h-5 w-5" />
            </div>
            <h3 className="font-display text-base font-bold">Transmissão em 4K · INCONCHAT Pro</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[#A1A1AA]">
              A transmissão de tela em <strong className="text-white">480p, 720p e 1080p Full HD</strong> é 100% gratuita.
              Para liberar <strong className="text-amber-300">4K Ultra HD (2160p)</strong> com taxa estendida, é necessário ativar a assinatura INCONCHAT Pro.
            </p>
            <button
              type="button"
              onClick={() => setProPromptOpen(false)}
              className="mt-4 min-h-[42px] w-full rounded-2xl bg-white text-xs font-semibold text-black"
            >
              Continuar com 480p–1080p grátis
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

