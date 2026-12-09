import { useEffect, useId, useRef, useState, type ChangeEvent, type PointerEvent, type WheelEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Camera,
  Check,
  Film,
  FlipHorizontal2,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Smile,
  Trash2,
  Type,
  Video,
  X,
  ZoomIn,
} from 'lucide-react';
import { apiFetch, uploadFileWithProgress } from '../lib/api.ts';
import { getInitials } from '../lib/format.ts';
import { fetchAuthorizedMediaUrl, isVideoMedia, useAuthorizedMediaUrl } from '../lib/media.ts';
import type { UserProfile } from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { IOSCameraModal } from './IOSCameraModal.tsx';
import { IosEmoji } from '../lib/iosEmoji.tsx';

interface ProfilePhotoEditorModalProps {
  currentAvatarUrl: string | null;
  subjectName?: string;
  title?: string;
  allowRemove?: boolean;
  purpose?: 'avatar' | 'banner';
  aspectShape?: 'circle' | 'banner';
  onUpdated?: (user: UserProfile) => void;
  onSaveUrl?: (avatarUrl: string | null) => Promise<void>;
  onClose: () => void;
}

const PHOTO_FILTERS = [
  { id: 'original', label: 'Original', css: 'none' },
  { id: 'noir', label: 'Noir P&B', css: 'grayscale(100%) contrast(130%) brightness(96%)' },
  { id: 'silver', label: 'Prata Suave', css: 'grayscale(100%) contrast(105%) brightness(107%)' },
  { id: 'contrast', label: 'Alto Contraste', css: 'grayscale(100%) contrast(155%) brightness(92%)' },
  { id: 'film', label: 'Filme Cinza', css: 'grayscale(85%) sepia(12%) contrast(116%)' },
  { id: 'warm', label: 'Sépia Escuro', css: 'grayscale(65%) sepia(28%) contrast(112%)' },
] as const;

const AVATAR_BACKGROUNDS = [
  { id: 'obsidian', label: 'Preto Puro', bg: '#09090B', fg: '#FFFFFF', ring: 'rgba(255,255,255,0.22)' },
  { id: 'graphite', label: 'Grafite', bg: '#1C1C1E', fg: '#FFFFFF', ring: 'rgba(255,255,255,0.25)' },
  { id: 'titanium', label: 'Titânio', bg: '#3A3A3C', fg: '#FFFFFF', ring: 'rgba(255,255,255,0.3)' },
  { id: 'slate', label: 'Cinza Fosco', bg: '#636366', fg: '#FFFFFF', ring: 'rgba(255,255,255,0.35)' },
  { id: 'silver', label: 'Prata iOS', bg: '#E5E5EA', fg: '#111111', ring: 'rgba(0,0,0,0.14)' },
  { id: 'purewhite', label: 'Branco', bg: '#FFFFFF', fg: '#000000', ring: 'rgba(0,0,0,0.16)' },
] as const;

const AVATAR_EMOJIS = [
  '🫧', '🖤', '🤍', '🕊️', '🌙', '⭐', '⚡', '🎧',
  '📸', '🎬', '☕', '💻', '🔒', '🗝️', '🧭', '🚀',
  '🪐', '🌊', '🏔️', '🌲', '🦊', '🐺', '🐈‍⬛', '🦅',
  '😎', '😌', '🫡', '✨', '🎭', '♟️', '🎵', '🪩',
];

const PREVIEW_SIZE = 264;
const EXPORT_SIZE = 512;
const BANNER_PREVIEW_W = 300;
const BANNER_PREVIEW_H = 112;
const BANNER_EXPORT_W = 1200;
const BANNER_EXPORT_H = 448;

export function ProfilePhotoEditorModal({
  currentAvatarUrl,
  subjectName = 'INCONCHAT',
  title = 'Foto de perfil',
  allowRemove = false,
  purpose = 'avatar',
  aspectShape = 'circle',
  onUpdated,
  onSaveUrl,
  onClose,
}: ProfilePhotoEditorModalProps) {
  const isBanner = aspectShape === 'banner';
  const viewW = isBanner ? BANNER_PREVIEW_W : PREVIEW_SIZE;
  const viewH = isBanner ? BANNER_PREVIEW_H : PREVIEW_SIZE;
  const exportW = isBanner ? BANNER_EXPORT_W : EXPORT_SIZE;
  const exportH = isBanner ? BANNER_EXPORT_H : EXPORT_SIZE;
  const [step, setStep] = useState<'menu' | 'camera' | 'crop' | 'avatar' | 'lightbox' | 'gif_preview' | 'video_trim'>('menu');
  const [cameraInitialMode, setCameraInitialMode] = useState<'photo' | 'video'>('photo');
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 1, h: 1 });
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  const [flipX, setFlipX] = useState(false);
  const [filterId, setFilterId] = useState<(typeof PHOTO_FILTERS)[number]['id']>('original');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraReady, setCameraReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const galleryInputId = useId();
  const nativeCameraInputId = useId();
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [transcodeProgress, setTranscodeProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { resolvedUrl: resolvedCurrentAvatar, mimeType: currentAvatarMime } = useAuthorizedMediaUrl(currentAvatarUrl);
  const isCurrentAvatarVideo = isVideoMedia(currentAvatarUrl, currentAvatarMime);
  const isCurrentAvatarGif = Boolean(
    currentAvatarMime === 'image/gif' || (currentAvatarUrl && /\.gif(\?|$)/i.test(currentAvatarUrl))
  );

  // GIF & 3–5s animated video / boomerang state
  const [pendingGifFile, setPendingGifFile] = useState<File | null>(null);
  const [pendingVideoFile, setPendingVideoFile] = useState<File | null>(null);
  const [videoDuration, setVideoDuration] = useState<number>(5);
  const [clipDuration, setClipDuration] = useState<3 | 4 | 5>(() => (aspectShape === 'banner' ? 3 : 5));
  const [reverseBoomerang, setReverseBoomerang] = useState<boolean>(() => aspectShape === 'banner');
  const [trimStart, setTrimStart] = useState<number>(0);

  // Avatar studio state
  const [avatarKind, setAvatarKind] = useState<'initials' | 'emoji'>('initials');
  const [avatarInitials, setAvatarInitials] = useState(() => getInitials(subjectName) || 'IC');
  const [avatarEmoji, setAvatarEmoji] = useState('🫧');
  const [avatarBgId, setAvatarBgId] = useState<(typeof AVATAR_BACKGROUNDS)[number]['id']>('graphite');
  const [avatarShowRing, setAvatarShowRing] = useState(true);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trimVideoRef = useRef<HTMLVideoElement | null>(null);
  const cancelVideoSaveRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const imgObjRef = useRef<HTMLImageElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);

  const revokeActiveBlob = () => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  };

  const attachVideoRef = (el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el && streamRef.current && el.srcObject !== streamRef.current) {
      el.srcObject = streamRef.current;
      el.play().catch(() => {});
      if (el.readyState >= 2) {
        setCameraReady(true);
      }
    }
  };

  useEffect(() => {
    if (step !== 'camera') return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (video && stream && video.srcObject !== stream) {
      video.srcObject = stream;
      video.play().catch(() => {});
      if (video.readyState >= 2) {
        setCameraReady(true);
      }
    }
  }, [step]);

  useEffect(() => {
    return () => {
      cancelVideoSaveRef.current = true;
      stopCamera();
      revokeActiveBlob();
    };
  }, []);

  const persistAvatarUrl = async (nextUrl: string | null) => {
    if (onSaveUrl) {
      await onSaveUrl(nextUrl);
      return;
    }
    const payload = purpose === 'banner' ? { bannerUrl: nextUrl } : { avatarUrl: nextUrl };
    const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    onUpdated?.(res.user);
  };

  const startCamera = async (mode: 'user' | 'environment' = facingMode) => {
    setError(null);
    stopCamera();
    setStep('camera');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('A câmera ao vivo não está disponível neste navegador. Use a câmera do dispositivo ou a galeria.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: mode, width: { ideal: 1080 }, height: { ideal: 1080 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
        setCameraReady(true);
      }
    } catch {
      setError('Permissão da câmera negada ou indisponível aqui. Use a câmera do dispositivo ou escolha da galeria.');
    }
  };

  const loadImageForCrop = (url: string, isBlob = false, fallbackFile?: File) => {
    if (isBlob) {
      if (blobUrlRef.current && blobUrlRef.current !== url) {
        revokeActiveBlob();
      }
      blobUrlRef.current = url;
    }
    const img = new Image();
    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) {
        setError('A imagem selecionada parece inválida.');
        return;
      }
      imgObjRef.current = img;
      setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setRotation(0);
      setFlipX(false);
      setFilterId('original');
      setSourceUrl(url);
      setStep('crop');
    };
    img.onerror = () => {
      if (fallbackFile) {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            loadImageForCrop(reader.result, false);
          } else {
            setError('Não foi possível abrir a imagem selecionada.');
          }
        };
        reader.onerror = () => {
          setError('Formato de imagem não suportado neste navegador. Use JPEG, PNG ou WebP.');
        };
        reader.readAsDataURL(fallbackFile);
        return;
      }
      setError('Formato de imagem não suportado neste navegador. Use JPEG, PNG ou WebP.');
    };
    img.src = url;
  };

  const handleEditCurrentAvatar = async () => {
    if (!currentAvatarUrl) return;
    setError(null);
    setLoadingExisting(true);
    try {
      const authorizedUrl = await fetchAuthorizedMediaUrl(currentAvatarUrl);
      const res = await fetch(authorizedUrl);
      if (!res.ok) throw new Error('Falha ao carregar a foto atual.');
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      loadImageForCrop(objUrl, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar a foto atual para edição.');
    } finally {
      setLoadingExisting(false);
    }
  };

  const openSelectedMediaFile = (file: File) => {
    const lowerName = file.name.toLowerCase();
    const isGif = file.type === 'image/gif' || lowerName.endsWith('.gif');
    const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(lowerName);
    const isImage = file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i.test(lowerName);

    if (!isImage && !isVideo) {
      setError('Selecione uma foto (JPEG, PNG, WebP), GIF animado ou vídeo curto (MP4/WebM).');
      return;
    }

    stopCamera();
    setError(null);

    if (isGif) {
      if (file.size > 50 * 1024 * 1024) {
        setError('O GIF animado deve ter no máximo 50 MB.');
        return;
      }
      revokeActiveBlob();
      const objUrl = URL.createObjectURL(file);
      blobUrlRef.current = objUrl;
      setPendingGifFile(file);
      setSourceUrl(objUrl);
      setStep('gif_preview');
      return;
    }

    if (isVideo) {
      if (file.size > 50 * 1024 * 1024) {
        setError('Selecione um vídeo de até 50 MB.');
        return;
      }
      revokeActiveBlob();
      const objUrl = URL.createObjectURL(file);
      blobUrlRef.current = objUrl;
      setPendingVideoFile(file);
      setVideoDuration(5);
      setClipDuration(isBanner ? 3 : 5);
      setReverseBoomerang(isBanner);
      setTrimStart(0);
      setSourceUrl(objUrl);
      setStep('video_trim');
      return;
    }

    try {
      const objUrl = URL.createObjectURL(file);
      loadImageForCrop(objUrl, true, file);
    } catch {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          loadImageForCrop(reader.result, false);
        } else {
          setError('Não foi possível abrir a imagem selecionada.');
        }
      };
      reader.onerror = () => setError('Não foi possível ler o arquivo da galeria.');
      reader.readAsDataURL(file);
    }
  };

  const handleFilePicked = (e: ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    window.setTimeout(() => {
      inputEl.value = '';
    }, 0);
    if (!file) return;
    openSelectedMediaFile(file);
  };

  const captureCameraFrame = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    stopCamera();
    loadImageForCrop(canvas.toDataURL('image/jpeg', 0.94), false);
  };

  const handleRemoveAvatar = async () => {
    setBusy(true);
    setError(null);
    try {
      await persistAvatarUrl(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover foto.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCropped = async () => {
    const img = imgObjRef.current;
    if (!img) return;
    setBusy(true);
    setUploadProgress(0);
    setError(null);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = exportW;
      canvas.height = exportH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas indisponível.');

      const activeFilter = PHOTO_FILTERS.find((f) => f.id === filterId)?.css || 'none';
      const supportsCtxFilter = typeof (ctx as unknown as { filter?: unknown }).filter === 'string';
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, exportW, exportH);
      if (supportsCtxFilter) {
        ctx.filter = activeFilter;
      }

      const isQuarterRotated = rotation % 180 !== 0;
      const effW = isQuarterRotated ? naturalSize.h : naturalSize.w;
      const effH = isQuarterRotated ? naturalSize.w : naturalSize.h;
      const baseScale = Math.max(viewW / effW, viewH / effH);
      const exportFactorX = exportW / viewW;
      const exportFactorY = exportH / viewH;
      const exportFactor = (exportFactorX + exportFactorY) / 2;

      ctx.save();
      ctx.translate(exportW / 2 + offset.x * exportFactor, exportH / 2 + offset.y * exportFactor);
      ctx.rotate((rotation * Math.PI) / 180);
      if (flipX) {
        ctx.scale(-1, 1);
      }
      const finalScale = baseScale * zoom * exportFactor;
      ctx.drawImage(
        img,
        (-naturalSize.w * finalScale) / 2,
        (-naturalSize.h * finalScale) / 2,
        naturalSize.w * finalScale,
        naturalSize.h * finalScale
      );
      ctx.restore();

      if (!supportsCtxFilter && filterId !== 'original') {
        const imgData = ctx.getImageData(0, 0, exportW, exportH);
        const d = imgData.data;
        const contrast = filterId === 'contrast' ? 1.55 : filterId === 'noir' ? 1.3 : filterId === 'film' ? 1.16 : filterId === 'warm' ? 1.12 : 1.05;
        const brightness = filterId === 'silver' ? 1.07 : filterId === 'contrast' ? 0.92 : filterId === 'noir' ? 0.96 : 1;
        const sepia = filterId === 'warm' ? 0.28 : filterId === 'film' ? 0.12 : 0;
        for (let i = 0; i < d.length; i += 4) {
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          let r = lum;
          let g = lum;
          let b = lum;
          if (sepia > 0) {
            r = lum * (1 + sepia * 0.35);
            g = lum * (1 + sepia * 0.12);
            b = lum * (1 - sepia * 0.24);
          }
          r = ((r * brightness - 128) * contrast) + 128;
          g = ((g * brightness - 128) * contrast) + 128;
          b = ((b * brightness - 128) * contrast) + 128;
          d[i] = Math.max(0, Math.min(255, r));
          d[i + 1] = Math.max(0, Math.min(255, g));
          d[i + 2] = Math.max(0, Math.min(255, b));
        }
        ctx.putImageData(imgData, 0, 0);
      }

      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b && b.size > 0 ? resolve(b) : reject(new Error('Falha ao gerar imagem.'))), 'image/jpeg', 0.92)
      );
      const mime = blob.type === 'image/png' || blob.type === 'image/webp' ? blob.type : 'image/jpeg';
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      const file = new File([blob], `${purpose}-${Date.now()}.${ext}`, { type: mime });
      const uploaded = await uploadFileWithProgress(file, (pct) => setUploadProgress(pct), purpose);
      await persistAvatarUrl(uploaded.url);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar foto.');
    } finally {
      setBusy(false);
      setUploadProgress(null);
    }
  };

  const handleSaveGifAvatar = async () => {
    if (!pendingGifFile) return;
    setBusy(true);
    setUploadProgress(0);
    setError(null);
    try {
      const uploaded = await uploadFileWithProgress(pendingGifFile, (pct) => setUploadProgress(pct), purpose);
      await persistAvatarUrl(uploaded.url);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar GIF no perfil.');
    } finally {
      setBusy(false);
      setUploadProgress(null);
    }
  };

  const handleSaveVideoAvatar = async () => {
    if (!pendingVideoFile || !sourceUrl) return;
    setBusy(true);
    setError(null);
    setTranscodeProgress(null);
    setUploadProgress(null);
    cancelVideoSaveRef.current = false;

    const effectiveLen = Math.min(clipDuration, Math.max(1.5, videoDuration || clipDuration));
    const supportsRecorder =
      typeof MediaRecorder !== 'undefined' &&
      typeof HTMLCanvasElement !== 'undefined' &&
      typeof HTMLCanvasElement.prototype.captureStream === 'function';
    const shouldEncodeBoomerang = reverseBoomerang && supportsRecorder;

    const canPassThroughDirectly =
      !shouldEncodeBoomerang &&
      trimStart < 0.15 &&
      (videoDuration <= 5.5 || isBanner) &&
      pendingVideoFile.size <= 50 * 1024 * 1024 &&
      (pendingVideoFile.type === 'video/mp4' || pendingVideoFile.type === 'video/webm');

    if (canPassThroughDirectly) {
      try {
        setUploadProgress(0);
        const uploaded = await uploadFileWithProgress(pendingVideoFile, (pct) => setUploadProgress(pct), purpose);
        await persistAvatarUrl(uploaded.url);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao salvar vídeo no perfil.');
      } finally {
        setBusy(false);
        setUploadProgress(null);
      }
      return;
    }

    let hiddenVideo: HTMLVideoElement | null = null;
    let captureStream: MediaStream | null = null;
    let rafId = 0;
    let safetyTimer = 0;
    let playbackInterval = 0;

    try {
      if (!supportsRecorder) {
        throw new Error('Seu navegador não suporta recorte de vídeo. Envie um vídeo de até 5 segundos em MP4/WebM.');
      }

      const canvas = document.createElement('canvas');
      const canvasW = isBanner ? 720 : 360;
      const canvasH = isBanner ? 268 : 360;
      canvas.width = canvasW;
      canvas.height = canvasH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Processamento de vídeo indisponível neste dispositivo. Use um vídeo de até 5s.');
      }

      hiddenVideo = document.createElement('video');
      hiddenVideo.src = sourceUrl;
      hiddenVideo.muted = true;
      hiddenVideo.playsInline = true;
      hiddenVideo.preload = 'auto';

      await new Promise<void>((resolve, reject) => {
        if (!hiddenVideo) return reject(new Error('Vídeo indisponível.'));
        const onReady = () => {
          cleanup();
          resolve();
        };
        const onErr = () => {
          cleanup();
          reject(new Error('Não foi possível ler o vídeo selecionado.'));
        };
        const timeout = window.setTimeout(() => {
          cleanup();
          reject(new Error('Tempo limite ao carregar o vídeo.'));
        }, 6000);
        const cleanup = () => {
          window.clearTimeout(timeout);
          hiddenVideo?.removeEventListener('loadeddata', onReady);
          hiddenVideo?.removeEventListener('error', onErr);
        };
        if (hiddenVideo.readyState >= 2) {
          cleanup();
          resolve();
        } else {
          hiddenVideo.addEventListener('loadeddata', onReady);
          hiddenVideo.addEventListener('error', onErr);
        }
      });

      const seekTo = async (sec: number) => {
        if (!hiddenVideo) return;
        hiddenVideo.currentTime = Math.max(0, sec);
        await new Promise<void>((resolve) => {
          if (!hiddenVideo) return resolve();
          const done = () => {
            hiddenVideo?.removeEventListener('seeked', done);
            window.clearTimeout(t);
            resolve();
          };
          const t = window.setTimeout(done, 1200);
          hiddenVideo.addEventListener('seeked', done);
        });
      };

      const vw = hiddenVideo.videoWidth || canvasW;
      const vh = hiddenVideo.videoHeight || canvasH;
      const coverScale = Math.max(canvasW / vw, canvasH / vh);
      const drawW = vw * coverScale;
      const drawH = vh * coverScale;
      const dx = (canvasW - drawW) / 2;
      const dy = (canvasH - drawH) / 2;

      const mimeCandidates = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
      const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

      let encodedBlob: Blob;

      if (shouldEncodeBoomerang) {
        const halfSec = Math.min(Math.max(1.2, effectiveLen / 2), Math.max(1.0, videoDuration - trimStart));
        const fps = 20;
        const frameIntervalMs = 1000 / fps;
        const totalHalfFrames = Math.max(12, Math.min(44, Math.round(halfSec * fps)));
        const frames: HTMLCanvasElement[] = [];

        setTranscodeProgress(2);
        for (let i = 0; i < totalHalfFrames; i++) {
          if (cancelVideoSaveRef.current) throw new Error('Cancelado.');
          const targetT = trimStart + (i / Math.max(1, totalHalfFrames - 1)) * halfSec;
          await seekTo(targetT);
          const snap = document.createElement('canvas');
          snap.width = canvasW;
          snap.height = canvasH;
          const sctx = snap.getContext('2d');
          if (sctx) {
            sctx.fillStyle = '#000000';
            sctx.fillRect(0, 0, canvasW, canvasH);
            sctx.drawImage(hiddenVideo, dx, dy, drawW, drawH);
            frames.push(snap);
          }
          setTranscodeProgress(Math.min(55, Math.round(((i + 1) / totalHalfFrames) * 55)));
        }

        if (frames.length < 2) {
          throw new Error('Não foi possível capturar quadros suficientes para a animação reversa.');
        }

        const sequence: HTMLCanvasElement[] = [
          ...frames,
          ...frames.slice(1, frames.length - 1).reverse(),
        ];

        ctx.drawImage(sequence[0], 0, 0);
        captureStream = canvas.captureStream(fps);
        const chunks: Blob[] = [];
        const recorder = mimeType
          ? new MediaRecorder(captureStream, { mimeType, videoBitsPerSecond: 1_400_000 })
          : new MediaRecorder(captureStream);

        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };

        encodedBlob = await new Promise<Blob>((resolve, reject) => {
          recorder.onstop = () => {
            const outMime = (recorder.mimeType || mimeType || 'video/webm').split(';')[0];
            const blob = new Blob(chunks, { type: outMime });
            if (blob.size > 0) resolve(blob);
            else reject(new Error('O clipe reverso gerado ficou vazio.'));
          };
          recorder.onerror = () => reject(new Error('Erro durante a gravação da animação reversa.'));

          recorder.start(180);
          let idx = 0;
          playbackInterval = window.setInterval(() => {
            if (cancelVideoSaveRef.current) {
              window.clearInterval(playbackInterval);
              if (recorder.state !== 'inactive') recorder.stop();
              return;
            }
            if (idx >= sequence.length) {
              window.clearInterval(playbackInterval);
              setTranscodeProgress(100);
              if (recorder.state !== 'inactive') {
                try {
                  recorder.stop();
                } catch {
                  // ignore
                }
              }
              return;
            }
            ctx.drawImage(sequence[idx], 0, 0);
            idx++;
            setTranscodeProgress(55 + Math.min(44, Math.round((idx / sequence.length) * 44)));
          }, frameIntervalMs);
        });
      } else {
        if (trimStart > 0.05) {
          await seekTo(trimStart);
        }

        captureStream = canvas.captureStream(24);
        const chunks: Blob[] = [];
        const recorder = mimeType
          ? new MediaRecorder(captureStream, { mimeType, videoBitsPerSecond: 1_200_000 })
          : new MediaRecorder(captureStream);

        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };

        const targetMs = Math.round(effectiveLen * 1000);
        encodedBlob = await new Promise<Blob>((resolve, reject) => {
          recorder.onstop = () => {
            const outMime = (recorder.mimeType || mimeType || 'video/webm').split(';')[0];
            const blob = new Blob(chunks, { type: outMime });
            if (blob.size > 0) resolve(blob);
            else reject(new Error('O clipe gerado ficou vazio. Tente outro vídeo.'));
          };
          recorder.onerror = () => reject(new Error('Erro durante a gravação do clipe.'));

          setTranscodeProgress(0);
          recorder.start(200);
          hiddenVideo!.play().catch(() => {});

          const startedAt = performance.now();
          let lastDraw = 0;

          const finishClip = () => {
            if (rafId) cancelAnimationFrame(rafId);
            window.clearTimeout(safetyTimer);
            if (recorder.state !== 'inactive') {
              try {
                recorder.stop();
              } catch {
                // ignore
              }
            }
          };

          safetyTimer = window.setTimeout(finishClip, targetMs + 1500);

          const stepFrame = (now: number) => {
            if (cancelVideoSaveRef.current || !hiddenVideo) {
              finishClip();
              return;
            }
            const elapsed = now - startedAt;
            if (elapsed - lastDraw >= 40) {
              ctx.fillStyle = '#000000';
              ctx.fillRect(0, 0, canvasW, canvasH);
              ctx.drawImage(hiddenVideo, dx, dy, drawW, drawH);
              lastDraw = elapsed;
              setTranscodeProgress(Math.min(99, Math.round((elapsed / targetMs) * 100)));
            }
            if (elapsed >= targetMs || hiddenVideo.ended) {
              setTranscodeProgress(100);
              finishClip();
              return;
            }
            rafId = requestAnimationFrame(stepFrame);
          };

          rafId = requestAnimationFrame(stepFrame);
        });
      }

      if (cancelVideoSaveRef.current) return;
      if (encodedBlob.size > 50 * 1024 * 1024) {
        throw new Error('O clipe excedeu o limite máximo de 50 MB.');
      }

      const ext = encodedBlob.type.includes('mp4') ? 'mp4' : 'webm';
      const finalFile = new File([encodedBlob], `${purpose}-${effectiveLen}s-${Date.now()}.${ext}`, {
        type: encodedBlob.type || 'video/webm',
      });

      setTranscodeProgress(null);
      setUploadProgress(0);
      const uploaded = await uploadFileWithProgress(finalFile, (pct) => setUploadProgress(pct), purpose);
      await persistAvatarUrl(uploaded.url);
      onClose();
    } catch (err) {
      if (!cancelVideoSaveRef.current) {
        setError(err instanceof Error ? err.message : 'Erro ao processar vídeo de perfil.');
      }
    } finally {
      if (rafId) cancelAnimationFrame(rafId);
      window.clearTimeout(safetyTimer);
      window.clearInterval(playbackInterval);
      captureStream?.getTracks().forEach((t) => t.stop());
      if (hiddenVideo) {
        hiddenVideo.pause();
        hiddenVideo.removeAttribute('src');
        hiddenVideo.load();
      }
      setBusy(false);
      setTranscodeProgress(null);
      setUploadProgress(null);
    }
  };

  const handleSaveCustomAvatar = async () => {
    setBusy(true);
    setUploadProgress(0);
    setError(null);
    try {
      const palette = AVATAR_BACKGROUNDS.find((b) => b.id === avatarBgId) || AVATAR_BACKGROUNDS[1];
      const canvas = document.createElement('canvas');
      canvas.width = EXPORT_SIZE;
      canvas.height = EXPORT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas indisponível.');

      ctx.fillStyle = palette.bg;
      ctx.fillRect(0, 0, EXPORT_SIZE, EXPORT_SIZE);

      if (avatarShowRing) {
        ctx.strokeStyle = palette.ring;
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.arc(EXPORT_SIZE / 2, EXPORT_SIZE / 2, EXPORT_SIZE / 2 - 22, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (avatarKind === 'emoji') {
        ctx.font = '210px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
        ctx.fillText(avatarEmoji || '🫧', EXPORT_SIZE / 2, EXPORT_SIZE / 2 + 12);
      } else {
        const cleanText = (avatarInitials.trim() || getInitials(subjectName) || 'IC').toUpperCase().slice(0, 3);
        ctx.fillStyle = palette.fg;
        const fontSize = cleanText.length >= 3 ? 156 : 192;
        ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif`;
        ctx.fillText(cleanText, EXPORT_SIZE / 2, EXPORT_SIZE / 2 + 8);
      }

      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b && b.size > 0 ? resolve(b) : reject(new Error('Falha ao gerar avatar.'))), 'image/png', 0.96)
      );
      const file = new File([blob], `custom-avatar-${Date.now()}.png`, { type: blob.type || 'image/png' });
      const uploaded = await uploadFileWithProgress(file, (pct) => setUploadProgress(pct), 'avatar');
      await persistAvatarUrl(uploaded.url);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar avatar.');
    } finally {
      setBusy(false);
      setUploadProgress(null);
    }
  };

  const clampOffset = (nextX: number, nextY: number, currentZoom: number) => {
    const limit = 135 * currentZoom;
    return {
      x: Math.max(-limit, Math.min(limit, nextX)),
      y: Math.max(-limit, Math.min(limit, nextY)),
    };
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchStartRef.current = { dist, zoom };
      dragStartRef.current = null;
    } else if (activePointersRef.current.size === 1) {
      dragStartRef.current = { x: e.clientX, y: e.clientY, origX: offset.x, origY: offset.y };
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!activePointersRef.current.has(e.pointerId)) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (pinchStartRef.current.dist > 0) {
        const nextZoom = Math.min(3, Math.max(1, pinchStartRef.current.zoom * (dist / pinchStartRef.current.dist)));
        setZoom(nextZoom);
        setOffset((prev) => clampOffset(prev.x, prev.y, nextZoom));
      }
      return;
    }

    if (!dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setOffset(clampOffset(dragStartRef.current.origX + dx, dragStartRef.current.origY + dy, zoom));
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    if (activePointersRef.current.size === 1) {
      const remaining = Array.from(activePointersRef.current.values())[0];
      dragStartRef.current = { x: remaining.x, y: remaining.y, origX: offset.x, origY: offset.y };
    } else {
      dragStartRef.current = null;
    }
  };

  const handleWheelZoom = (e: WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.12 : -0.12;
    setZoom((prev) => {
      const next = Math.min(3, Math.max(1, Number((prev + delta).toFixed(2))));
      setOffset((o) => clampOffset(o.x, o.y, next));
      return next;
    });
  };

  const activeFilterCss = PHOTO_FILTERS.find((f) => f.id === filterId)?.css || 'none';
  const isQuarterRotated = rotation % 180 !== 0;
  const effW = isQuarterRotated ? naturalSize.h : naturalSize.w;
  const effH = isQuarterRotated ? naturalSize.w : naturalSize.h;
  const basePreviewScale = Math.max(viewW / effW, viewH / effH);
  const activePalette = AVATAR_BACKGROUNDS.find((b) => b.id === avatarBgId) || AVATAR_BACKGROUNDS[1];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        stopCamera();
        onClose();
      }}
    >
      <input
        id={galleryInputId}
        ref={fileInputRef}
        type="file"
        accept="image/*,video/mp4,video/webm,video/quicktime"
        onChange={handleFilePicked}
        onClick={(e) => e.stopPropagation()}
        className="sr-only"
      />
      <input
        id={nativeCameraInputId}
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture="user"
        onChange={handleFilePicked}
        onClick={(e) => e.stopPropagation()}
        className="sr-only"
      />

      <AnimatePresence mode="wait">
        {step === 'menu' && (
          <motion.div
            key="menu"
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            className="pb-safe w-full max-w-sm space-y-2 p-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Compact Identity Preview Header */}
            <div className="flex items-center gap-3 rounded-2xl border border-black/10 bg-white px-4 py-3 shadow-xl dark:border-white/[0.1] dark:bg-[#1C1C1E]">
              <Avatar src={currentAvatarUrl} name={subjectName} size="md" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-black dark:text-white">{title}</p>
                <p className="truncate text-xs text-[#8E8E93]">{subjectName}</p>
              </div>
              {currentAvatarUrl && (
                <button
                  type="button"
                  onClick={() => setStep('lightbox')}
                  aria-label="Ver foto em tela cheia"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/5 text-black hover:bg-black/10 dark:bg-white/10 dark:text-white"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {error && (
              <div className="rounded-2xl bg-[#1C1C1E] px-4 py-2.5 text-center text-xs text-[#FF453A]">
                {error}
              </div>
            )}

            <div className="divide-y divide-black/[0.08] overflow-hidden rounded-2xl border border-black/10 bg-white shadow-2xl dark:divide-white/[0.08] dark:border-white/[0.1] dark:bg-[#1C1C1E]">
              {currentAvatarUrl && !isCurrentAvatarVideo && !isCurrentAvatarGif && (
                <button
                  type="button"
                  disabled={loadingExisting || busy}
                  onClick={handleEditCurrentAvatar}
                  className="flex min-h-[50px] w-full items-center justify-between px-4 text-left text-sm font-medium text-black hover:bg-black/[0.04] disabled:opacity-50 dark:text-white dark:hover:bg-white/[0.05]"
                >
                  <span>{loadingExisting ? 'Carregando foto atual...' : 'Ajustar / aplicar filtro na atual'}</span>
                  {loadingExisting ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[#8E8E93]" />
                  ) : (
                    <SlidersHorizontal className="h-4 w-4 text-[#8E8E93]" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setCameraInitialMode('photo');
                  startCamera('user');
                }}
                className="flex min-h-[50px] w-full items-center justify-between px-4 text-left text-sm font-medium text-black hover:bg-black/[0.04] dark:text-white dark:hover:bg-white/[0.05]"
              >
                <span>Tirar foto com a câmera</span>
                <Camera className="h-4 w-4 text-[#8E8E93]" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setCameraInitialMode('video');
                  setStep('camera');
                }}
                className="flex min-h-[50px] w-full items-center justify-between px-4 text-left text-sm font-medium text-black hover:bg-black/[0.04] dark:text-white dark:hover:bg-white/[0.05]"
              >
                <span>Gravar vídeo animado (4–5s)</span>
                <Video className="h-4 w-4 text-[#8E8E93]" />
              </button>
              <label
                htmlFor={galleryInputId}
                className="flex min-h-[50px] w-full cursor-pointer items-center justify-between px-4 text-left text-sm font-medium text-black hover:bg-black/[0.04] dark:text-white dark:hover:bg-white/[0.05]"
              >
                <span>Escolher foto, GIF ou vídeo</span>
                <ImageIcon className="h-4 w-4 text-[#8E8E93]" />
              </label>
              {!isBanner && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep('avatar');
                  }}
                  className="flex min-h-[50px] w-full items-center justify-between px-4 text-left text-sm font-medium text-black hover:bg-black/[0.04] dark:text-white dark:hover:bg-white/[0.05]"
                >
                  <span>Criar avatar (Emoji ou Iniciais)</span>
                  <Smile className="h-4 w-4 text-[#8E8E93]" />
                </button>
              )}
              {allowRemove && currentAvatarUrl && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRemoveAvatar}
                  className="flex min-h-[50px] w-full items-center justify-between px-4 text-left text-sm font-medium text-[#FF453A] hover:bg-[#FF453A]/10 disabled:opacity-50"
                >
                  <span>{isBanner ? 'Remover banner atual' : 'Remover foto atual'}</span>
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>

            {!allowRemove && (
              <p className="px-2 text-center text-[11px] leading-relaxed text-[#8E8E93]">
                {isBanner
                  ? 'Banner com suporte a foto, GIF animado ou vídeo MP4/WebM de até 50 MB.'
                  : 'Perfil com suporte a foto, GIF animado ou vídeo em loop de até 50 MB.'}
              </p>
            )}

            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] w-full rounded-2xl border border-black/10 bg-white text-sm font-semibold text-black shadow-xl dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
            >
              Cancelar
            </button>
          </motion.div>
        )}

        {step === 'lightbox' && currentAvatarUrl && (
          <motion.div
            key="lightbox"
            initial={{ scale: 0.96, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.96, opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            className="flex w-full max-w-md flex-col items-center gap-4 p-5 text-white"
          >
            <div className="flex w-full items-center justify-between">
              <button
                type="button"
                onClick={() => setStep('menu')}
                className="rounded-full bg-white/15 px-3.5 py-1.5 text-xs font-medium hover:bg-white/25"
              >
                Opções
              </button>
              <span className="truncate px-2 text-sm font-semibold">{subjectName}</span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fechar"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {resolvedCurrentAvatar ? (
              isCurrentAvatarVideo ? (
                <video
                  src={resolvedCurrentAvatar}
                  autoPlay
                  loop
                  muted
                  playsInline
                  controls
                  className="h-[320px] w-[320px] rounded-full border-2 border-white/15 bg-black object-cover shadow-2xl"
                />
              ) : (
                <img
                  src={resolvedCurrentAvatar}
                  alt={subjectName}
                  className="max-h-[68vh] w-full max-w-[340px] rounded-full border-2 border-white/15 object-cover shadow-2xl"
                />
              )
            ) : (
              <div className="flex h-[280px] w-[280px] items-center justify-center rounded-full border-2 border-white/15 bg-[#1C1C1E]">
                <Loader2 className="h-6 w-6 animate-spin text-white/70" />
              </div>
            )}
            {!isCurrentAvatarVideo && !isCurrentAvatarGif && (
              <button
                type="button"
                onClick={handleEditCurrentAvatar}
                disabled={loadingExisting}
                className="flex min-h-[42px] items-center gap-2 rounded-full bg-white px-5 text-xs font-semibold text-black disabled:opacity-50"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>{loadingExisting ? 'Abrindo editor...' : 'Editar esta foto'}</span>
              </button>
            )}
          </motion.div>
        )}

        {step === 'camera' && (
          <IOSCameraModal
            enableVideo={cameraInitialMode === 'video'}
            initialMode={cameraInitialMode}
            maxVideoSeconds={cameraInitialMode === 'video' ? 5 : undefined}
            muteAudioForVideo={cameraInitialMode === 'video'}
            initialFacing="user"
            title={cameraInitialMode === 'video' ? 'Vídeo de perfil (5s)' : title}
            onCapture={(file) => openSelectedMediaFile(file)}
            onClose={() => setStep('menu')}
          />
        )}

        {step === 'gif_preview' && sourceUrl && pendingGifFile && (
          <motion.div
            key="gif_preview"
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 400, damping: 32 }}
            className="pb-safe w-full max-w-md overflow-hidden rounded-t-3xl border border-black/10 bg-white text-black shadow-2xl dark:border-white/[0.1] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-black/[0.08] px-5 py-3.5 dark:border-white/[0.08]">
              <button
                type="button"
                disabled={busy}
                onClick={() => setStep('menu')}
                className="text-sm font-medium text-[#8E8E93] hover:text-black dark:hover:text-white"
              >
                Voltar
              </button>
              <h3 className="text-base font-semibold">GIF animado</h3>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveGifAvatar}
                className="flex items-center gap-1 text-sm font-semibold text-black disabled:opacity-50 dark:text-white"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                <span>{busy ? 'Salvando' : 'Usar'}</span>
              </button>
            </div>
            <div className="space-y-4 p-6 text-center">
              {error && <p className="text-xs text-[#FF453A]">{error}</p>}
              {uploadProgress !== null && (
                <div className="space-y-1 text-left">
                  <div className="flex justify-between text-[11px] font-medium text-[#8E8E93]">
                    <span>Enviando GIF</span>
                    <span className="font-mono-tabular">{uploadProgress}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                    <div className="h-full rounded-full bg-black transition-all dark:bg-white" style={{ width: `${uploadProgress}%` }} />
                  </div>
                </div>
              )}
              <div
                className={`mx-auto overflow-hidden border-2 border-black/15 bg-black shadow-xl dark:border-white/20 ${
                  isBanner ? 'h-28 w-full max-w-[300px] rounded-2xl' : 'h-56 w-56 rounded-full'
                }`}
              >
                <img src={sourceUrl} alt="Prévia GIF" className="h-full w-full object-cover" />
              </div>
              <p className="text-xs text-[#8E8E93]">
                A animação original do GIF será reproduzida em loop no seu {isBanner ? 'banner de perfil' : 'perfil'}.
              </p>
            </div>
          </motion.div>
        )}

        {step === 'video_trim' && sourceUrl && pendingVideoFile && (
          <motion.div
            key="video_trim"
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 400, damping: 32 }}
            className="pb-safe w-full max-w-md overflow-hidden rounded-t-3xl border border-black/10 bg-white text-black shadow-2xl dark:border-white/[0.1] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-black/[0.08] px-5 py-3.5 dark:border-white/[0.08]">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  cancelVideoSaveRef.current = true;
                  setStep('menu');
                }}
                className="text-sm font-medium text-[#8E8E93] hover:text-black dark:hover:text-white"
              >
                Voltar
              </button>
              <h3 className="text-base font-semibold">Vídeo de perfil</h3>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveVideoAvatar}
                className="flex items-center gap-1 text-sm font-semibold text-black disabled:opacity-50 dark:text-white"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                <span>{busy ? 'Salvando' : 'Usar'}</span>
              </button>
            </div>

            <div className="space-y-4 p-5">
              {error && <p className="text-center text-xs text-[#FF453A]">{error}</p>}

              {(transcodeProgress !== null || uploadProgress !== null) && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-medium text-[#8E8E93]">
                    <span>{transcodeProgress !== null ? 'Preparando clipe animado' : 'Enviando vídeo'}</span>
                    <span className="font-mono-tabular">{transcodeProgress ?? uploadProgress}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                    <div
                      className="h-full rounded-full bg-black transition-all dark:bg-white"
                      style={{ width: `${transcodeProgress ?? uploadProgress ?? 0}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-col items-center">
                <div
                  className={`relative overflow-hidden border-2 border-black/15 bg-black shadow-xl dark:border-white/20 ${
                    isBanner ? 'h-28 w-full max-w-[300px] rounded-2xl' : 'h-56 w-56 rounded-full'
                  }`}
                >
                  <video
                    ref={trimVideoRef}
                    src={sourceUrl}
                    autoPlay
                    loop
                    muted
                    playsInline
                    onLoadedMetadata={(e) => {
                      const d = e.currentTarget.duration;
                      const validDur = Number.isFinite(d) && d > 0 ? d : 5;
                      setVideoDuration(validDur);
                      if (isBanner) {
                        setClipDuration(validDur >= 4 ? 4 : 3);
                      } else if (validDur < 4.5 && validDur >= 3.5) {
                        setClipDuration(4);
                      }
                    }}
                    onTimeUpdate={(e) => {
                      const v = e.currentTarget;
                      const span = reverseBoomerang ? Math.max(1.0, clipDuration / 2) : clipDuration;
                      const maxEnd = Math.min(videoDuration || span, trimStart + span);
                      if (v.currentTime >= maxEnd || v.currentTime < trimStart - 0.1) {
                        v.currentTime = trimStart;
                      }
                    }}
                    className="h-full w-full object-cover"
                  />
                  <span className="font-mono-tabular pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/75 px-2.5 py-0.5 text-[11px] font-semibold text-white backdrop-blur-sm">
                    <Film className="mr-1 inline h-3 w-3" />
                    {Math.min(clipDuration, Math.max(1, Math.round(videoDuration)))}s {reverseBoomerang ? '· Reverso' : 'em loop'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#F2F2F7] p-1 dark:bg-[#1C1C1E]">
                {([3, 4, 5] as const).map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setClipDuration(sec);
                      const span = reverseBoomerang ? sec / 2 : sec;
                      setTrimStart((prev) => Math.min(prev, Math.max(0, videoDuration - span)));
                    }}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                      clipDuration === sec
                        ? 'bg-white text-black shadow-sm dark:bg-[#2C2C2E] dark:text-white'
                        : 'text-[#8E8E93]'
                    }`}
                  >
                    {sec} segundos
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => setReverseBoomerang((v) => !v)}
                className="flex min-h-[44px] w-full items-center justify-between rounded-2xl bg-[#F2F2F7] px-3.5 py-2.5 text-left dark:bg-[#1C1C1E]"
              >
                <div>
                  <p className="text-xs font-semibold text-black dark:text-white">
                    Animação reversa (Vai e Volta)
                  </p>
                  <p className="text-[11px] text-[#8E8E93]">
                    Ciclo contínuo ida e volta ({clipDuration}s) sem corte seco
                  </p>
                </div>
                <span
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                    reverseBoomerang
                      ? 'bg-black text-white dark:bg-white dark:text-black'
                      : 'bg-black/10 text-[#8E8E93] dark:bg-white/10'
                  }`}
                >
                  {reverseBoomerang ? 'Ativada' : 'Normal'}
                </span>
              </button>

              {videoDuration > (reverseBoomerang ? clipDuration / 2 : clipDuration) + 0.3 && (
                <div className="space-y-1.5 rounded-2xl bg-[#F2F2F7] px-3.5 py-3 dark:bg-[#1C1C1E]">
                  <div className="flex justify-between text-[11px] font-medium text-[#8E8E93]">
                    <span>Início do trecho</span>
                    <span className="font-mono-tabular">
                      {trimStart.toFixed(1)}s –{' '}
                      {Math.min(
                        videoDuration,
                        trimStart + (reverseBoomerang ? clipDuration / 2 : clipDuration)
                      ).toFixed(1)}
                      s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(
                      0.1,
                      Number((videoDuration - (reverseBoomerang ? clipDuration / 2 : clipDuration)).toFixed(1))
                    )}
                    step={0.1}
                    disabled={busy}
                    value={trimStart}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setTrimStart(next);
                      if (trimVideoRef.current) {
                        trimVideoRef.current.currentTime = next;
                      }
                    }}
                    className="w-full accent-black dark:accent-white"
                  />
                </div>
              )}

              <p className="text-center text-[11px] text-[#8E8E93]">
                {reverseBoomerang
                  ? `O clipe vai reproduzir ida e volta suavemente em ${clipDuration} segundos sem defeitos.`
                  : 'O vídeo do perfil é reproduzido sem som e em loop suave contínuo.'}
              </p>
            </div>
          </motion.div>
        )}

        {step === 'crop' && sourceUrl && (
          <motion.div
            key="crop"
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 400, damping: 32 }}
            className="pb-safe w-full max-w-md overflow-hidden rounded-t-3xl border border-black/10 bg-white text-black shadow-2xl dark:border-white/[0.1] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-black/[0.08] px-5 py-3.5 dark:border-white/[0.08]">
              <button
                type="button"
                disabled={busy}
                onClick={() => setStep('menu')}
                className="text-sm font-medium text-[#8E8E93] hover:text-black dark:hover:text-white"
              >
                Voltar
              </button>
              <h3 className="text-base font-semibold">Ajustar foto</h3>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveCropped}
                className="flex items-center gap-1 text-sm font-semibold text-black disabled:opacity-50 dark:text-white"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                <span>{busy ? 'Salvando' : 'Salvar'}</span>
              </button>
            </div>

            <div className="space-y-4 p-5">
              {error && <p className="text-center text-xs text-[#FF453A]">{error}</p>}

              {uploadProgress !== null && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-medium text-[#8E8E93]">
                    <span>Enviando imagem</span>
                    <span className="font-mono-tabular">{uploadProgress}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                    <div
                      className="h-full rounded-full bg-black transition-all dark:bg-white"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Interactive Crop Viewport */}
              <div className="flex flex-col items-center">
                <div
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  onWheel={handleWheelZoom}
                  style={{ width: viewW, height: viewH }}
                  className={`relative cursor-grab touch-none overflow-hidden border-2 border-black/15 bg-black shadow-inner active:cursor-grabbing dark:border-white/20 ${
                    isBanner ? 'rounded-2xl' : 'rounded-full'
                  }`}
                >
                  <img
                    src={sourceUrl}
                    alt="Prévia da foto"
                    draggable={false}
                    style={{
                      width: naturalSize.w * basePreviewScale,
                      height: naturalSize.h * basePreviewScale,
                      filter: activeFilterCss,
                      transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px) rotate(${rotation}deg) scaleX(${flipX ? -1 : 1}) scale(${zoom})`,
                    }}
                    className="pointer-events-none absolute left-1/2 top-1/2 max-w-none select-none"
                  />
                </div>
                <p className="mt-2 text-[11px] text-[#8E8E93]">Arraste para enquadrar · Use pinça ou slider para zoom</p>
              </div>

              {/* Zoom, Rotate, Flip & Reset Controls */}
              <div className="flex items-center gap-2 rounded-2xl bg-[#F2F2F7] px-3 py-2.5 dark:bg-[#1C1C1E]">
                <ZoomIn className="h-4 w-4 shrink-0 text-[#8E8E93]" />
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.05}
                  value={zoom}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setZoom(next);
                    setOffset((o) => clampOffset(o.x, o.y, next));
                  }}
                  aria-label="Zoom da foto"
                  className="flex-1 accent-black dark:accent-white"
                />
                <button
                  type="button"
                  onClick={() => setFlipX((v) => !v)}
                  aria-label="Espelhar horizontalmente"
                  title="Espelhar"
                  className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                    flipX
                      ? 'bg-black text-white dark:bg-white dark:text-black'
                      : 'bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15'
                  }`}
                >
                  <FlipHorizontal2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  aria-label="Girar 90 graus"
                  title="Girar 90°"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setOffset({ x: 0, y: 0 });
                    setRotation(0);
                    setFlipX(false);
                    setFilterId('original');
                  }}
                  aria-label="Redefinir ajustes"
                  title="Redefinir"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Editorial Monochrome Filters */}
              <div>
                <p className="mb-2 text-xs font-medium text-[#8E8E93]">Filtros</p>
                <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                  {PHOTO_FILTERS.map((f) => {
                    const active = filterId === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setFilterId(f.id)}
                        className={`flex shrink-0 flex-col items-center gap-1.5 rounded-2xl border p-1.5 transition-colors ${
                          active
                            ? 'border-black bg-black/5 dark:border-white dark:bg-white/10'
                            : 'border-transparent hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="h-12 w-12 overflow-hidden rounded-full bg-black">
                          <img
                            src={sourceUrl}
                            alt={f.label}
                            style={{ filter: f.css }}
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <span className="text-[11px] font-medium">{f.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {step === 'avatar' && (
          <motion.div
            key="avatar"
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 400, damping: 32 }}
            className="pb-safe max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-black/10 bg-white text-black shadow-2xl dark:border-white/[0.1] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-black/[0.08] bg-white px-5 py-3.5 dark:border-white/[0.08] dark:bg-[#101010]">
              <button
                type="button"
                disabled={busy}
                onClick={() => setStep('menu')}
                className="text-sm font-medium text-[#8E8E93] hover:text-black dark:hover:text-white"
              >
                Voltar
              </button>
              <h3 className="text-base font-semibold">Criar avatar</h3>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveCustomAvatar}
                className="flex items-center gap-1 text-sm font-semibold text-black disabled:opacity-50 dark:text-white"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                <span>{busy ? 'Salvando' : 'Usar'}</span>
              </button>
            </div>

            <div className="space-y-4 p-5">
              {error && <p className="text-center text-xs text-[#FF453A]">{error}</p>}

              {uploadProgress !== null && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-medium text-[#8E8E93]">
                    <span>Salvando avatar</span>
                    <span className="font-mono-tabular">{uploadProgress}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                    <div
                      className="h-full rounded-full bg-black transition-all dark:bg-white"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Live Avatar Preview */}
              <div className="flex flex-col items-center">
                <div
                  style={{
                    backgroundColor: activePalette.bg,
                    color: activePalette.fg,
                    boxShadow: avatarShowRing ? `inset 0 0 0 6px ${activePalette.ring}` : undefined,
                  }}
                  className="flex h-36 w-36 items-center justify-center rounded-full shadow-lg transition-colors"
                >
                  {avatarKind === 'emoji' ? (
                    <IosEmoji char={avatarEmoji} size={64} />
                  ) : (
                    <span className="select-none font-display text-5xl font-bold tracking-tight">
                      {(avatarInitials.trim() || getInitials(subjectName) || 'IC').toUpperCase().slice(0, 3)}
                    </span>
                  )}
                </div>
              </div>

              {/* Mode Switcher: Initials vs Emoji */}
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#F2F2F7] p-1 dark:bg-[#1C1C1E]">
                <button
                  type="button"
                  onClick={() => setAvatarKind('initials')}
                  className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    avatarKind === 'initials'
                      ? 'bg-white text-black shadow-sm dark:bg-[#2C2C2E] dark:text-white'
                      : 'text-[#8E8E93]'
                  }`}
                >
                  <Type className="h-3.5 w-3.5" />
                  <span>Iniciais / Monograma</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAvatarKind('emoji')}
                  className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    avatarKind === 'emoji'
                      ? 'bg-white text-black shadow-sm dark:bg-[#2C2C2E] dark:text-white'
                      : 'text-[#8E8E93]'
                  }`}
                >
                  <Smile className="h-3.5 w-3.5" />
                  <span>Emoji iOS 26</span>
                </button>
              </div>

              {avatarKind === 'initials' ? (
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#8E8E93]">
                    Letras do monograma (até 3)
                  </label>
                  <input
                    type="text"
                    maxLength={3}
                    value={avatarInitials}
                    onChange={(e) => setAvatarInitials(e.target.value.toUpperCase())}
                    placeholder={getInitials(subjectName)}
                    className="min-h-[44px] w-full rounded-xl bg-[#F2F2F7] px-4 text-center font-display text-lg font-bold uppercase tracking-wider focus:outline-none dark:bg-[#1C1C1E]"
                  />
                </div>
              ) : (
                <div>
                  <p className="mb-2 text-xs font-medium text-[#8E8E93]">Escolha um emoji</p>
                  <div className="grid grid-cols-8 gap-1.5 rounded-2xl bg-[#F2F2F7] p-2.5 dark:bg-[#1C1C1E]">
                    {AVATAR_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => setAvatarEmoji(em)}
                        className={`flex h-10 items-center justify-center rounded-xl transition-transform active:scale-90 ${
                          avatarEmoji === em
                            ? 'bg-black/15 ring-1 ring-black dark:bg-white/20 dark:ring-white'
                            : 'hover:bg-black/5 dark:hover:bg-white/5'
                        }`}
                      >
                        <IosEmoji char={em} size={24} />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Monochrome Backdrop Swatches */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-medium text-[#8E8E93]">Fundo editorial</p>
                  <button
                    type="button"
                    onClick={() => setAvatarShowRing((v) => !v)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      avatarShowRing
                        ? 'bg-black text-white dark:bg-white dark:text-black'
                        : 'bg-[#F2F2F7] text-[#8E8E93] dark:bg-[#1C1C1E]'
                    }`}
                  >
                    Borda {avatarShowRing ? 'Ativa' : 'Oculta'}
                  </button>
                </div>
                <div className="grid grid-cols-6 gap-2">
                  {AVATAR_BACKGROUNDS.map((swatch) => {
                    const selected = avatarBgId === swatch.id;
                    return (
                      <button
                        key={swatch.id}
                        type="button"
                        onClick={() => setAvatarBgId(swatch.id)}
                        title={swatch.label}
                        style={{ backgroundColor: swatch.bg }}
                        className={`h-10 w-full rounded-xl border transition-transform active:scale-95 ${
                          selected
                            ? 'scale-105 border-2 border-black ring-2 ring-black/20 dark:border-white dark:ring-white/30'
                            : 'border-black/15 dark:border-white/15'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
