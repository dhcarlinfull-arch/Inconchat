import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Grid3x3,
  Image as ImageIcon,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Video,
  X,
  Zap,
  ZapOff,
} from 'lucide-react';
import { formatCallDuration } from '../lib/format.ts';

interface IOSCameraModalProps {
  enableVideo?: boolean;
  initialMode?: 'photo' | 'video';
  maxVideoSeconds?: number;
  muteAudioForVideo?: boolean;
  initialFacing?: 'user' | 'environment';
  title?: string;
  onCapture: (file: File) => void;
  onClose: () => void;
}

export function IOSCameraModal({
  enableVideo = false,
  initialMode = 'photo',
  maxVideoSeconds,
  muteAudioForVideo = false,
  initialFacing = 'environment',
  title = 'Câmera',
  onCapture,
  onClose,
}: IOSCameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const nativeFileInputRef = useRef<HTMLInputElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const [facing, setFacing] = useState<'user' | 'environment'>(initialFacing);
  const [captureMode, setCaptureMode] = useState<'photo' | 'video'>(enableVideo ? initialMode : 'photo');
  const [zoom, setZoom] = useState<1 | 2>(1);
  const [showGrid, setShowGrid] = useState(false);
  const [flashOn, setFlashOn] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [shutterFlash, setShutterFlash] = useState(false);

  const [capturedFile, setCapturedFile] = useState<File | null>(null);
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string | null>(null);
  const [capturedKind, setCapturedKind] = useState<'image' | 'video'>('image');

  const stopStream = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  }, []);

  const startStream = useCallback(
    async (targetFacing: 'user' | 'environment', withAudio: boolean) => {
      stopStream();
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Câmera ao vivo indisponível neste navegador. Use a câmera nativa abaixo.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: maxVideoSeconds ? 720 : 1920 },
            height: { ideal: maxVideoSeconds ? 720 : 1080 },
          },
          audio: withAudio && !muteAudioForVideo,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraReady(true);
      } catch {
        // Fallback without strict facing constraint
        try {
          const fallbackStream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: withAudio,
          });
          streamRef.current = fallbackStream;
          if (videoRef.current) {
            videoRef.current.srcObject = fallbackStream;
            await videoRef.current.play().catch(() => {});
          }
          setCameraReady(true);
        } catch {
          setCameraError('Permissão de câmera bloqueada ou sem dispositivo detectado.');
        }
      }
    },
    [stopStream]
  );

  useEffect(() => {
    if (!capturedFile) {
      void startStream(facing, enableVideo && captureMode === 'video');
    }
    return () => {
      stopStream();
    };
  }, [facing, captureMode, enableVideo, capturedFile, startStream, stopStream]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!recording) {
      setRecordSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setRecordSeconds((s) => s + 1);
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [recording]);

  useEffect(() => {
    if (!recording || !maxVideoSeconds) return;
    if (recordSeconds >= maxVideoSeconds && recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
      setRecording(false);
    }
  }, [recording, recordSeconds, maxVideoSeconds]);

  // Apply hardware torch when rear camera supports it
  const toggleFlash = async () => {
    const next = !flashOn;
    setFlashOn(next);
    const track = streamRef.current?.getVideoTracks()[0];
    if (track && typeof track.applyConstraints === 'function') {
      try {
        await track.applyConstraints({
          advanced: [{ torch: next } as MediaTrackConstraintSet],
        });
      } catch {
        // Fallback to screen flash on capture
      }
    }
  };

  const setPreview = (file: File, kind: 'image' | 'video') => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const url = URL.createObjectURL(file);
    previewUrlRef.current = url;
    setCapturedFile(file);
    setCapturedPreviewUrl(url);
    setCapturedKind(kind);
    stopStream();
  };

  const handleTakePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    setShutterFlash(true);
    window.setTimeout(() => setShutterFlash(false), 180);

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const cropScale = zoom === 2 ? 0.5 : 1;
    const sw = Math.round(vw * cropScale);
    const sh = Math.round(vh * cropScale);
    const sx = Math.round((vw - sw) / 2);
    const sy = Math.round((vh - sh) / 2);

    const maxDim = 1600;
    const outRatio = Math.min(1, maxDim / Math.max(sw, sh));
    const outW = Math.max(1, Math.round(sw * outRatio));
    const outH = Math.max(1, Math.round(sh * outRatio));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (facing === 'user') {
      ctx.translate(outW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `inconchat-foto-${Date.now()}.jpg`, { type: 'image/jpeg' });
        setPreview(file, 'image');
      },
      'image/jpeg',
      0.92
    );
  };

  const handleToggleRecordVideo = () => {
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }

    const stream = streamRef.current;
    if (!stream || typeof MediaRecorder === 'undefined') {
      setCameraError('Gravação direta de vídeo não suportada; use o seletor nativo.');
      return;
    }

    const mimeCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
    const supportedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    recordChunksRef.current = [];
    const rec = supportedMime ? new MediaRecorder(stream, { mimeType: supportedMime }) : new MediaRecorder(stream);
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
    };
    rec.onstop = () => {
      const mime = rec.mimeType || 'video/webm';
      const ext = mime.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(recordChunksRef.current, { type: mime });
      if (blob.size > 0) {
        const file = new File([blob], `inconchat-video-${Date.now()}.${ext}`, { type: mime.split(';')[0] });
        setPreview(file, 'video');
      }
    };
    recorderRef.current = rec;
    rec.start(250);
    setRecording(true);
  };

  const handleRetake = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setCapturedFile(null);
    setCapturedPreviewUrl(null);
  };

  const handleNativeFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const isVideo = file.type.startsWith('video/');
    setPreview(file, isVideo ? 'video' : 'image');
  };

  return (
    <div className="fixed inset-0 z-[70] flex flex-col justify-between bg-black text-white select-none">
      {/* Hidden native fallback */}
      <input
        ref={nativeFileInputRef}
        type="file"
        accept={enableVideo ? 'image/*,video/*' : 'image/*'}
        capture={facing === 'user' ? 'user' : 'environment'}
        className="hidden"
        onChange={handleNativeFilePick}
      />

      {/* Top Controls Bar */}
      <div className="pt-safe relative z-20 flex items-center justify-between bg-gradient-to-b from-black/80 via-black/40 to-transparent px-4 pb-6 pt-3">
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar câmera"
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 backdrop-blur-md active:scale-95"
        >
          <X className="h-5 w-5" />
        </button>

        {capturedFile ? (
          <span className="font-display text-sm font-semibold tracking-tight">Pré-visualização</span>
        ) : recording ? (
          <div className="flex items-center gap-2 rounded-full bg-[#FF453A] px-3.5 py-1.5 text-xs font-bold tracking-wider shadow-lg">
            <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
            <span className="font-mono-tabular">
              {formatCallDuration(recordSeconds)}
              {maxVideoSeconds ? ` / ${formatCallDuration(maxVideoSeconds)}` : ''}
            </span>
          </div>
        ) : (
          <span className="font-display text-sm font-semibold tracking-tight text-white/90">{title}</span>
        )}

        {!capturedFile ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleFlash}
              aria-label={flashOn ? 'Desativar flash' : 'Ativar flash'}
              className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition-colors ${
                flashOn ? 'bg-white text-black' : 'bg-white/10 text-white'
              }`}
            >
              {flashOn ? <Zap className="h-5 w-5" /> : <ZapOff className="h-5 w-5" />}
            </button>
            <button
              type="button"
              onClick={() => setShowGrid((g) => !g)}
              aria-label="Grade de enquadramento"
              className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition-colors ${
                showGrid ? 'bg-white text-black' : 'bg-white/10 text-white'
              }`}
            >
              <Grid3x3 className="h-5 w-5" />
            </button>
          </div>
        ) : (
          <div className="w-11" />
        )}
      </div>

      {/* Main Viewfinder / Preview Stage */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-black">
        {capturedFile && capturedPreviewUrl ? (
          capturedKind === 'video' ? (
            <video
              src={capturedPreviewUrl}
              controls
              autoPlay
              playsInline
              className="h-full w-full object-contain"
            />
          ) : (
            <img
              src={capturedPreviewUrl}
              alt="Foto capturada"
              className="h-full w-full object-contain"
            />
          )
        ) : cameraError ? (
          <div className="mx-6 flex max-w-sm flex-col items-center rounded-3xl border border-white/10 bg-[#1C1C1E] p-6 text-center">
            <Camera className="mb-3 h-10 w-10 text-white/70" />
            <p className="font-display text-base font-bold">Câmera do sistema</p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#8E8E93]">{cameraError}</p>
            <button
              type="button"
              onClick={() => nativeFileInputRef.current?.click()}
              className="mt-4 flex min-h-[44px] items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-black"
            >
              <Sparkles className="h-4 w-4" />
              <span>Abrir câmera nativa</span>
            </button>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{
                transform: `${facing === 'user' ? 'scaleX(-1) ' : ''}scale(${zoom})`,
              }}
              className="h-full w-full object-cover transition-transform duration-300 ease-out"
            />

            {/* Rule-of-Thirds iOS Grid */}
            {showGrid && (
              <div className="pointer-events-none absolute inset-0">
                <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/25" />
                <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/25" />
                <div className="absolute top-1/3 left-0 right-0 h-px bg-white/25" />
                <div className="absolute top-2/3 left-0 right-0 h-px bg-white/25" />
              </div>
            )}

            {/* 1x / 2x iOS Zoom Toggle */}
            {cameraReady && captureMode === 'photo' && (
              <div className="absolute bottom-5 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/55 p-1 backdrop-blur-md">
                {([1, 2] as const).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setZoom(z)}
                    className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-all ${
                      zoom === z ? 'bg-white text-black' : 'text-white/80 hover:text-white'
                    }`}
                  >
                    {z}x
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {/* Shutter Flash Animation */}
        {shutterFlash && (
          <div
            className={`pointer-events-none absolute inset-0 z-30 ${
              flashOn ? 'bg-white opacity-95' : 'bg-white opacity-50'
            }`}
          />
        )}
      </div>

      {/* Bottom Shutter / Action Bar */}
      <div className="pb-safe relative z-20 bg-gradient-to-t from-black via-black/85 to-transparent px-6 pb-8 pt-5">
        {capturedFile ? (
          <div className="mx-auto flex max-w-md items-center justify-between gap-4">
            <button
              type="button"
              onClick={handleRetake}
              className="flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-full bg-[#1C1C1E] px-5 text-sm font-semibold text-white active:scale-95"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Refazer</span>
            </button>
            <button
              type="button"
              onClick={() => onCapture(capturedFile)}
              className="flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-full bg-white px-5 text-sm font-bold text-black shadow-lg active:scale-95"
            >
              <Check className="h-4 w-4" />
              <span>{capturedKind === 'video' ? 'Usar Vídeo' : 'Usar Foto'}</span>
            </button>
          </div>
        ) : (
          <div className="mx-auto flex max-w-md flex-col items-center gap-4">
            {enableVideo && (
              <div className="flex items-center gap-6 text-xs font-bold tracking-widest">
                <button
                  type="button"
                  disabled={recording}
                  onClick={() => setCaptureMode('photo')}
                  className={`transition-colors ${
                    captureMode === 'photo' ? 'text-white' : 'text-white/45'
                  }`}
                >
                  FOTO
                </button>
                <button
                  type="button"
                  disabled={recording}
                  onClick={() => setCaptureMode('video')}
                  className={`transition-colors ${
                    captureMode === 'video' ? 'text-[#FF453A]' : 'text-white/45'
                  }`}
                >
                  VÍDEO
                </button>
              </div>
            )}

            <div className="flex w-full items-center justify-between">
              {/* Native gallery/system camera */}
              <button
                type="button"
                disabled={recording}
                onClick={() => nativeFileInputRef.current?.click()}
                aria-label="Abrir galeria ou câmera nativa"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-white/12 backdrop-blur-md active:scale-95 disabled:opacity-40"
              >
                <ImageIcon className="h-5 w-5" />
              </button>

              {/* iOS Shutter Button */}
              {captureMode === 'photo' ? (
                <button
                  type="button"
                  disabled={!cameraReady}
                  onClick={handleTakePhoto}
                  aria-label="Tirar foto"
                  className="flex h-[76px] w-[76px] items-center justify-center rounded-full border-4 border-white p-1 transition-transform active:scale-90 disabled:opacity-40"
                >
                  <span className="h-full w-full rounded-full bg-white" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!cameraReady}
                  onClick={handleToggleRecordVideo}
                  aria-label={recording ? 'Parar gravação' : 'Gravar vídeo'}
                  className="flex h-[76px] w-[76px] items-center justify-center rounded-full border-4 border-white p-1.5 transition-transform active:scale-90 disabled:opacity-40"
                >
                  <span
                    className={`transition-all duration-200 ${
                      recording ? 'h-7 w-7 rounded-md bg-[#FF453A]' : 'h-full w-full rounded-full bg-[#FF453A]'
                    }`}
                  />
                </button>
              )}

              {/* Switch Front / Rear Camera */}
              <button
                type="button"
                disabled={recording}
                onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}
                aria-label="Alternar câmera frontal e traseira"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-white/12 backdrop-blur-md active:scale-95 disabled:opacity-40"
              >
                {captureMode === 'video' && !cameraReady ? (
                  <Video className="h-5 w-5" />
                ) : (
                  <RefreshCw className="h-5 w-5" />
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
