import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, Image as ImageIcon, Loader2, QrCode, RefreshCw, Search, X } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { UserProfile } from '../types.ts';

interface QrScannerModalProps {
  currentUserId?: string;
  onResolvedUser: (userId: string) => void;
  onClose: () => void;
}

export function extractInconIdentifierFromQr(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed);
      const param = parsed.searchParams.get('inconid') || parsed.searchParams.get('id');
      if (param) return param.trim().toUpperCase();
    }
  } catch {
    // ignore invalid URL
  }

  const inconMatch = trimmed.match(/INC-[A-Z0-9]{2,6}-[A-Z0-9]{2,6}/i);
  if (inconMatch) return inconMatch[0].toUpperCase();

  if (trimmed.toUpperCase().startsWith('INCONCHAT:')) {
    return trimmed.slice('INCONCHAT:'.length).trim();
  }

  const handleMatch = trimmed.match(/^@?[a-z0-9_]{3,24}$/i);
  if (handleMatch) return handleMatch[0];

  return trimmed.slice(0, 64);
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

export function QrScannerModal({ currentUserId, onResolvedUser, onClose }: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const resolvingRef = useRef(false);

  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [manualInput, setManualInput] = useState('');

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const resolveScannedPayload = useCallback(
    async (rawText: string) => {
      if (resolvingRef.current) return;
      const query = extractInconIdentifierFromQr(rawText);
      if (!query || query.length < 2) {
        setScanError('QR Code não reconhecido como perfil INCONCHAT.');
        return;
      }

      resolvingRef.current = true;
      setResolving(true);
      setScanError(null);
      try {
        const res = await apiFetch<{ users: UserProfile[] }>(
          `/api/users/search?q=${encodeURIComponent(query)}`
        );
        const list = res.users || [];
        const exact =
          list.find((u) => u.inconId.toUpperCase() === query.toUpperCase()) ||
          list.find((u) => u.username && `@${u.username}`.toLowerCase() === query.toLowerCase()) ||
          list[0];

        if (!exact) {
          setScanError(`Nenhum contato encontrado para "${query}".`);
          resolvingRef.current = false;
          setResolving(false);
          return;
        }
        if (currentUserId && exact.id === currentUserId) {
          setScanError('Este QR Code pertence ao seu próprio perfil.');
          resolvingRef.current = false;
          setResolving(false);
          return;
        }

        stopCamera();
        onResolvedUser(exact.id);
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Erro ao localizar contato online.');
        resolvingRef.current = false;
        setResolving(false);
      }
    },
    [currentUserId, onResolvedUser, stopCamera]
  );

  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;
    let detector: BarcodeDetectorLike | null = null;

    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        const Ctor = (window as unknown as { BarcodeDetector: new (opts: { formats: string[] }) => BarcodeDetectorLike })
          .BarcodeDetector;
        detector = new Ctor({ formats: ['qr_code'] });
      } catch {
        detector = null;
      }
    }

    const start = async () => {
      stopCamera();
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Câmera indisponível neste navegador. Importe uma imagem ou digite o INCONID.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        timerId = window.setInterval(async () => {
          if (cancelled || resolvingRef.current) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (!video || !canvas || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

          if (detector) {
            try {
              const codes = await detector.detect(video);
              const val = codes.find((c) => c.rawValue)?.rawValue;
              if (val) {
                void resolveScannedPayload(val);
                return;
              }
            } catch {
              // Fallback to jsQR below
            }
          }

          const maxSide = 640;
          const ratio = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
          const w = Math.max(1, Math.round(video.videoWidth * ratio));
          const h = Math.max(1, Math.round(video.videoHeight * ratio));
          if (canvas.width !== w) canvas.width = w;
          if (canvas.height !== h) canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;
          ctx.drawImage(video, 0, 0, w, h);
          const imageData = ctx.getImageData(0, 0, w, h);
          const decoded = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
          if (decoded?.data) {
            void resolveScannedPayload(decoded.data);
          }
        }, 180);
      } catch {
        setCameraError('Permissão de câmera recusada. Selecione uma imagem da galeria ou digite o código.');
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearInterval(timerId);
      stopCamera();
    };
  }, [facing, resolveScannedPayload, stopCamera]);

  const handlePickQrImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanError(null);

    const imgUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Falha ao ler imagem'));
        img.src = imgUrl;
      });
      const maxSide = 1024;
      const ratio = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * ratio));
      const h = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const decoded = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (decoded?.data) {
        await resolveScannedPayload(decoded.data);
      } else {
        setScanError('Nenhum QR Code válido encontrado nesta imagem.');
      }
    } catch {
      setScanError('Não foi possível analisar a imagem selecionada.');
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  };

  return (
    <div className="fixed inset-0 z-[75] flex flex-col justify-between bg-black text-white">
      <canvas ref={canvasRef} className="hidden" />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handlePickQrImage}
      />

      {/* Top Header */}
      <div className="pt-safe relative z-20 flex items-center justify-between bg-gradient-to-b from-black/85 to-transparent px-4 pb-6 pt-3">
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar scanner QR"
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/12 backdrop-blur-md"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-2">
          <QrCode className="h-4 w-4" />
          <span className="font-display text-sm font-bold tracking-tight">Escanear QR INCONID</span>
        </div>

        <button
          type="button"
          onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}
          aria-label="Trocar câmera"
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/12 backdrop-blur-md"
        >
          <RefreshCw className="h-5 w-5" />
        </button>
      </div>

      {/* Camera / Reticle */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-black">
        {cameraError ? (
          <div className="mx-6 max-w-sm rounded-3xl border border-white/10 bg-[#1C1C1E] p-6 text-center">
            <Camera className="mx-auto mb-3 h-9 w-9 text-white/70" />
            <p className="font-display text-sm font-bold">Leitor por câmera indisponível</p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#8E8E93]">{cameraError}</p>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`h-full w-full object-cover ${facing === 'user' ? '-scale-x-100' : ''}`}
            />

            {/* High-Contrast Monochrome Viewfinder Overlay */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/35">
              <div className="relative h-64 w-64 rounded-3xl border-2 border-white/30 bg-transparent shadow-[0_0_0_9999px_rgba(0,0,0,0.48)]">
                <span className="absolute -left-0.5 -top-0.5 h-8 w-8 rounded-tl-3xl border-l-4 border-t-4 border-white" />
                <span className="absolute -right-0.5 -top-0.5 h-8 w-8 rounded-tr-3xl border-r-4 border-t-4 border-white" />
                <span className="absolute -bottom-0.5 -left-0.5 h-8 w-8 rounded-bl-3xl border-b-4 border-l-4 border-white" />
                <span className="absolute -bottom-0.5 -right-0.5 h-8 w-8 rounded-br-3xl border-b-4 border-r-4 border-white" />
                {resolving && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center rounded-3xl bg-black/70 backdrop-blur-sm">
                    <Loader2 className="h-8 w-8 animate-spin text-white" />
                    <span className="mt-2 text-xs font-semibold">Localizando contato...</span>
                  </div>
                )}
              </div>
              <p className="mt-6 rounded-full bg-black/65 px-4 py-1.5 text-xs font-medium text-white/90 backdrop-blur-md">
                Aponte para o QR Code INCONCHAT de qualquer pessoa
              </p>
            </div>
          </>
        )}
      </div>

      {/* Bottom Gallery + Manual Fallback */}
      <div className="pb-safe relative z-20 space-y-3 bg-gradient-to-t from-black via-black/90 to-transparent px-4 pb-6 pt-4">
        {scanError && (
          <div className="mx-auto max-w-md rounded-2xl border border-[#FF453A]/30 bg-[#FF453A]/15 px-3.5 py-2 text-center text-xs text-[#FF6961]">
            {scanError}
          </div>
        )}

        <div className="mx-auto flex max-w-md items-center gap-2">
          <button
            type="button"
            onClick={() => galleryInputRef.current?.click()}
            className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-2xl bg-[#1C1C1E] px-4 text-xs font-semibold text-white"
          >
            <ImageIcon className="h-4 w-4" />
            <span>Imagem</span>
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (manualInput.trim()) void resolveScannedPayload(manualInput);
            }}
            className="flex flex-1 items-center gap-2 rounded-2xl border border-white/10 bg-[#1C1C1E] px-3 py-1.5"
          >
            <Search className="h-4 w-4 shrink-0 text-[#8E8E93]" />
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="Ou cole o link / INC-XXXX-XX"
              className="w-full bg-transparent text-xs text-white placeholder-[#8E8E93] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!manualInput.trim() || resolving}
              className="rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-40"
            >
              Ir
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
