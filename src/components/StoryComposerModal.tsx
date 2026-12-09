import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Camera, Image as ImageIcon, Pencil, RotateCcw, Sliders, Smile, Trash2, Type, X } from 'lucide-react';
import { apiFetch, uploadFileWithProgress } from '../lib/api.ts';
import type { StoryOverlay } from '../types.ts';
import { EmojiPicker } from './EmojiPicker.tsx';
import { IOSCameraModal } from './IOSCameraModal.tsx';
import { IosEmoji, IosEmojiText } from '../lib/iosEmoji.tsx';

interface StoryComposerModalProps {
  initialMode?: 'text' | 'camera';
  onClose: () => void;
  onPublished: () => void;
}

interface DrawStroke {
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>; // normalized 0..1 coordinates
}

const STORY_BG_COLORS = ['#000000', '#1C1C1E', '#142920', '#1B2432', '#2B1B2E'];
const DRAW_COLORS = ['#FFFFFF', '#000000', '#FF453A', '#20C878', '#0A84FF'];
const FILTERS = [
  { id: 'none', label: 'Original', css: '' },
  { id: 'grayscale(100%) contrast(1.15)', label: 'P&B', css: 'grayscale(100%) contrast(1.15)' },
  { id: 'contrast(1.25) brightness(0.9)', label: 'Noir', css: 'contrast(1.25) brightness(0.9)' },
  { id: 'sepia(0.35) contrast(1.05)', label: 'Quente', css: 'sepia(0.35) contrast(1.05)' },
  { id: 'saturate(1.2) hue-rotate(-10deg)', label: 'Frio', css: 'saturate(1.2) hue-rotate(-10deg)' },
];

export function StoryComposerModal({ initialMode = 'text', onClose, onPublished }: StoryComposerModalProps) {
  const [mode, setMode] = useState<'text' | 'media'>('text');
  const [cameraOpen, setCameraOpen] = useState(initialMode === 'camera');
  const [textContent, setTextContent] = useState('');
  const [bgColor, setBgColor] = useState(STORY_BG_COLORS[0]);
  const [privacy, setPrivacy] = useState<'contacts' | 'public'>('contacts');
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreview, setMediaPreview] = useState<string | null>(null);
  const [filterCss, setFilterCss] = useState('');
  const [brightness, setBrightness] = useState(1);
  const [overlays, setOverlays] = useState<StoryOverlay[]>([]);
  const [overlayText, setOverlayText] = useState('');
  const [showOverlayTextInput, setShowOverlayTextInput] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  // Drawing layer state
  const [drawMode, setDrawMode] = useState(false);
  const [drawColor, setDrawColor] = useState(DRAW_COLORS[0]);
  const [drawWidth, setDrawWidth] = useState(5);
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const activeStrokeRef = useRef<DrawStroke | null>(null);
  const draggingOverlayIdRef = useRef<string | null>(null);

  const [uploadPct, setUploadPct] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const redrawCanvas = (list: DrawStroke[], inProgress?: DrawStroke | null) => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);

    const all = inProgress ? [...list, inProgress] : list;
    for (const stroke of all) {
      if (stroke.points.length === 0) continue;
      ctx.save();
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      const first = stroke.points[0];
      ctx.moveTo(first.x * w, first.y * h);
      if (stroke.points.length === 1) {
        ctx.lineTo(first.x * w + 0.01, first.y * h + 0.01);
      } else {
        for (let i = 1; i < stroke.points.length; i++) {
          ctx.lineTo(stroke.points[i].x * w, stroke.points[i].y * h);
        }
      }
      ctx.stroke();
      ctx.restore();
    }
  };

  useEffect(() => {
    redrawCanvas(strokes, activeStrokeRef.current);
  }, [strokes, mode, mediaPreview]);

  const applyMediaFile = (file: File) => {
    setError(null);
    setDrawMode(false);
    setMediaFile(file);
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const objUrl = URL.createObjectURL(file);
    previewUrlRef.current = objUrl;
    setMediaPreview(objUrl);
    setMode('media');
  };

  const handleFilePick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    applyMediaFile(file);
  };

  const addOverlay = (kind: 'text' | 'emoji', content: string) => {
    const yOffset = 22 + ((overlays.length * 12) % 55);
    const xOffset = 50;
    setOverlays((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        kind,
        content,
        x: xOffset,
        y: yOffset,
        scale: kind === 'emoji' ? 2.2 : 1,
        color: '#FFFFFF',
      },
    ]);
  };

  const getRelativePoint = (clientX: number, clientY: number) => {
    const stage = stageRef.current;
    if (!stage) return { x: 0.5, y: 0.5 };
    const rect = stage.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  };

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingOverlayIdRef.current && stageRef.current) {
      const rect = stageRef.current.getBoundingClientRect();
      const xPct = Math.max(8, Math.min(92, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100));
      const yPct = Math.max(8, Math.min(92, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100));
      const id = draggingOverlayIdRef.current;
      setOverlays((prev) => prev.map((ov) => (ov.id === id ? { ...ov, x: xPct, y: yPct } : ov)));
      return;
    }

    if (drawMode && activeStrokeRef.current) {
      const pt = getRelativePoint(e.clientX, e.clientY);
      activeStrokeRef.current.points.push(pt);
      redrawCanvas(strokes, activeStrokeRef.current);
    }
  };

  const handleStagePointerUp = () => {
    draggingOverlayIdRef.current = null;
    if (drawMode && activeStrokeRef.current) {
      const finished = activeStrokeRef.current;
      activeStrokeRef.current = null;
      if (finished.points.length > 0) {
        setStrokes((prev) => [...prev, finished]);
      }
    }
  };

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawMode) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getRelativePoint(e.clientX, e.clientY);
    activeStrokeRef.current = {
      color: drawColor,
      width: drawWidth,
      points: [pt],
    };
    redrawCanvas(strokes, activeStrokeRef.current);
  };

  const effectiveFilter = [filterCss, brightness !== 1 ? `brightness(${brightness})` : '']
    .filter(Boolean)
    .join(' ');

  const renderCompositeImage = async (): Promise<File | null> => {
    if (strokes.length === 0) return mediaFile;

    const canvas = document.createElement('canvas');
    const stageWidth = stageRef.current?.clientWidth || 360;

    if (mode === 'media' && mediaPreview && mediaFile && !mediaFile.type.startsWith('video/')) {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Falha ao carregar imagem para desenho.'));
        image.src = mediaPreview;
      });
      canvas.width = img.naturalWidth || 720;
      canvas.height = img.naturalHeight || 960;
      const ctx = canvas.getContext('2d');
      if (!ctx) return mediaFile;
      if (effectiveFilter) ctx.filter = effectiveFilter;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      ctx.filter = 'none';

      const scaleFactor = canvas.width / Math.max(1, stageWidth);
      for (const stroke of strokes) {
        if (stroke.points.length === 0) continue;
        ctx.save();
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.width * scaleFactor;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x * canvas.width, stroke.points[0].y * canvas.height);
        for (let i = 1; i < stroke.points.length; i++) {
          ctx.lineTo(stroke.points[i].x * canvas.width, stroke.points[i].y * canvas.height);
        }
        ctx.stroke();
        ctx.restore();
      }
    } else if (mode === 'text') {
      canvas.width = 720;
      canvas.height = 960;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const scaleFactor = canvas.width / Math.max(1, stageWidth);
      for (const stroke of strokes) {
        if (stroke.points.length === 0) continue;
        ctx.save();
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.width * scaleFactor;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x * canvas.width, stroke.points[0].y * canvas.height);
        for (let i = 1; i < stroke.points.length; i++) {
          ctx.lineTo(stroke.points[i].x * canvas.width, stroke.points[i].y * canvas.height);
        }
        ctx.stroke();
        ctx.restore();
      }
    } else {
      return mediaFile;
    }

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) return mediaFile;
    return new File([blob], `story-${Date.now()}.jpg`, { type: 'image/jpeg' });
  };

  const normalizeImageForUpload = async (file: File): Promise<File> => {
    const standard = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
    if (standard.has(file.type) && file.size <= 8 * 1024 * 1024) {
      return file;
    }
    if (!mediaPreview) return file;
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Falha ao processar imagem.'));
        image.src = mediaPreview;
      });
      const maxDim = 1600;
      const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round((img.naturalWidth || 720) * ratio));
      canvas.height = Math.max(1, Math.round((img.naturalHeight || 960) * ratio));
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      if (!blob) return file;
      return new File([blob], `story-${Date.now()}.jpg`, { type: 'image/jpeg' });
    } catch {
      return file;
    }
  };

  const handlePublish = async () => {
    setError(null);
    setSubmitting(true);
    try {
      let mediaUrl: string | null = null;
      let resolvedType: 'text' | 'image' | 'video' = 'text';
      let appliedFilter = effectiveFilter || null;

      if (mode === 'media' && mediaFile) {
        const isVideo = mediaFile.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(mediaFile.name);
        let fileToUpload: File | null = null;
        if (!isVideo && strokes.length > 0) {
          fileToUpload = await renderCompositeImage();
          appliedFilter = null; // already baked into composited image
        } else if (!isVideo) {
          fileToUpload = await normalizeImageForUpload(mediaFile);
        } else {
          fileToUpload = mediaFile;
        }
        if (!fileToUpload) throw new Error('Arquivo de mídia inválido.');
        const uploaded = await uploadFileWithProgress(fileToUpload, setUploadPct);
        mediaUrl = uploaded.url;
        resolvedType = uploaded.mime.startsWith('video/') ? 'video' : 'image';
      } else if (mode === 'text' && strokes.length > 0) {
        const drawingFile = await renderCompositeImage();
        if (drawingFile) {
          const uploaded = await uploadFileWithProgress(drawingFile, setUploadPct);
          mediaUrl = uploaded.url;
          resolvedType = 'image';
        }
      }

      if (resolvedType === 'text' && !textContent.trim() && overlays.length === 0) {
        throw new Error('Escreva uma atualização, desenhe ou selecione uma foto/vídeo.');
      }

      await apiFetch('/api/stories', {
        method: 'POST',
        body: JSON.stringify({
          type: resolvedType,
          mediaUrl,
          textContent: textContent.trim(),
          bgColor,
          filterCss: appliedFilter,
          overlays,
          privacy,
        }),
      });

      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      onPublished();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao publicar atualização.');
    } finally {
      setSubmitting(false);
    }
  };

  const canDrawOnCurrentMode = mode === 'text' || (mode === 'media' && !mediaFile?.type.startsWith('video/'));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/85 backdrop-blur-sm sm:items-center">
      <div className="flex max-h-[94vh] w-full max-w-md flex-col overflow-y-auto rounded-t-3xl border border-white/[0.1] bg-[#101010] p-4 pb-safe text-white sm:rounded-3xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-base font-bold">Nova atualização</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1C1C1E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switch */}
        <div className="mb-3 grid grid-cols-3 gap-1.5 rounded-xl bg-[#1C1C1E] p-1">
          <button
            type="button"
            onClick={() => setMode('text')}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium ${
              mode === 'text' ? 'bg-white text-black' : 'text-[#8E8E93]'
            }`}
          >
            <Type className="h-3.5 w-3.5" />
            <span>Texto</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium ${
              mode === 'media' ? 'bg-white text-black' : 'text-[#8E8E93]'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            <span>Galeria</span>
          </button>
          <button
            type="button"
            onClick={() => setCameraOpen(true)}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium ${
              cameraOpen ? 'bg-white text-black' : 'text-[#8E8E93]'
            }`}
          >
            <Camera className="h-3.5 w-3.5" />
            <span>Câmera</span>
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,video/mp4,video/webm,video/quicktime"
          onChange={handleFilePick}
          className="hidden"
        />

        {/* Stage / Canvas */}
        <div
          ref={stageRef}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerUp}
          onPointerCancel={handleStagePointerUp}
          className="relative mb-3 flex aspect-[9/12] max-h-[44vh] w-full items-center justify-center overflow-hidden rounded-2xl bg-black touch-none"
        >
          {mode === 'media' && mediaPreview ? (
            <>
              {mediaFile?.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(mediaFile?.name || '') ? (
                <video
                  src={mediaPreview}
                  controls
                  playsInline
                  style={{ filter: effectiveFilter || undefined }}
                  className="h-full w-full object-cover"
                />
              ) : (
                <img
                  src={mediaPreview}
                  alt="Pré-visualização"
                  style={{ filter: effectiveFilter || undefined }}
                  className="h-full w-full object-cover select-none"
                  draggable={false}
                />
              )}
            </>
          ) : (
            <div
              className="flex h-full w-full items-center justify-center p-6"
              style={{ backgroundColor: bgColor }}
            >
              <textarea
                value={textContent}
                onChange={(e) => setTextContent(e.target.value)}
                maxLength={320}
                placeholder="Escreva sua atualização..."
                rows={4}
                className={`emoji-ios relative z-10 w-full resize-none bg-transparent text-center text-lg font-semibold text-white placeholder-white/45 focus:outline-none ${
                  drawMode ? 'pointer-events-none' : ''
                }`}
              />
            </div>
          )}

          {/* Freehand Drawing Canvas */}
          {canDrawOnCurrentMode && (
            <canvas
              ref={drawCanvasRef}
              onPointerDown={handleCanvasPointerDown}
              className={`absolute inset-0 z-10 h-full w-full ${
                drawMode ? 'cursor-crosshair pointer-events-auto' : 'pointer-events-none'
              }`}
            />
          )}

          {/* Draggable Overlays */}
          {overlays.map((ov) => (
            <div
              key={ov.id}
              onPointerDown={(e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                e.stopPropagation();
                draggingOverlayIdRef.current = ov.id;
              }}
              className={`group absolute z-20 -translate-x-1/2 -translate-y-1/2 cursor-grab select-none active:cursor-grabbing ${
                ov.kind === 'emoji'
                  ? 'drop-shadow-md'
                  : 'rounded-xl bg-black/65 px-3 py-1.5 text-sm font-semibold text-white backdrop-blur-sm'
              }`}
              style={{ left: `${ov.x}%`, top: `${ov.y}%` }}
            >
              {ov.kind === 'emoji' ? (
                <IosEmoji char={ov.content} size={40} />
              ) : (
                <span>
                  <IosEmojiText text={ov.content} />
                </span>
              )}
              <button
                type="button"
                onClick={() => setOverlays((prev) => prev.filter((x) => x.id !== ov.id))}
                aria-label="Remover elemento"
                className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-black text-white shadow ring-1 ring-white/30"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>

        {/* Editing Toolbar */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setShowEmojiPicker((v) => !v);
                  setShowFilters(false);
                  setDrawMode(false);
                }}
                className={`flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs ${
                  showEmojiPicker ? 'bg-white text-black font-semibold' : 'bg-[#1C1C1E] text-white'
                }`}
              >
                <Smile className="h-3.5 w-3.5" />
                <span>Emojis</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowOverlayTextInput((v) => !v);
                  setDrawMode(false);
                }}
                className={`flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs ${
                  showOverlayTextInput ? 'bg-white text-black font-semibold' : 'bg-[#1C1C1E] text-white'
                }`}
              >
                <Type className="h-3.5 w-3.5" />
                <span>Texto</span>
              </button>
              {canDrawOnCurrentMode && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawMode((v) => !v);
                    setShowEmojiPicker(false);
                    setShowFilters(false);
                  }}
                  className={`flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs ${
                    drawMode ? 'bg-white text-black font-semibold' : 'bg-[#1C1C1E] text-white'
                  }`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Desenho</span>
                </button>
              )}
              {mode === 'media' && !mediaFile?.type.startsWith('video/') && (
                <button
                  type="button"
                  onClick={() => {
                    setShowFilters((v) => !v);
                    setShowEmojiPicker(false);
                    setDrawMode(false);
                  }}
                  className={`flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs ${
                    showFilters ? 'bg-white text-black font-semibold' : 'bg-[#1C1C1E] text-white'
                  }`}
                >
                  <Sliders className="h-3.5 w-3.5" />
                  <span>Filtros</span>
                </button>
              )}
            </div>

            <select
              value={privacy}
              onChange={(e) => setPrivacy(e.target.value as 'contacts' | 'public')}
              className="h-9 rounded-xl bg-[#1C1C1E] px-2.5 text-xs text-white focus:outline-none"
            >
              <option value="contacts">Contatos</option>
              <option value="public">Público</option>
            </select>
          </div>

        {/* Freehand Drawing Tools */}
        {drawMode && canDrawOnCurrentMode && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#1C1C1E] p-3">
            <div className="flex items-center gap-1.5">
              {DRAW_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setDrawColor(hex)}
                  aria-label={`Cor ${hex}`}
                  className={`h-6 w-6 rounded-full border-2 ${
                    drawColor === hex ? 'border-white scale-110' : 'border-white/25'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {[3, 6, 10].map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setDrawWidth(w)}
                  aria-label={`Espessura ${w}`}
                  className={`flex h-7 w-7 items-center justify-center rounded-lg ${
                    drawWidth === w ? 'bg-white text-black' : 'bg-[#2C2C2E] text-white'
                  }`}
                >
                  <span
                    className="rounded-full bg-current"
                    style={{ width: Math.min(14, w + 3), height: Math.min(14, w + 3) }}
                  />
                </button>
              ))}

              <button
                type="button"
                disabled={strokes.length === 0}
                onClick={() => setStrokes((prev) => prev.slice(0, -1))}
                aria-label="Desfazer traço"
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#2C2C2E] text-white disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={strokes.length === 0}
                onClick={() => setStrokes([])}
                aria-label="Limpar desenho"
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#2C2C2E] text-[#FF453A] disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {showOverlayTextInput && (
          <div className="mb-3 flex gap-2">
            <input
              type="text"
              value={overlayText}
              onChange={(e) => setOverlayText(e.target.value)}
              placeholder="Texto sobre a imagem..."
              className="h-9 flex-1 rounded-xl bg-[#1C1C1E] px-3 text-xs text-white focus:outline-none"
            />
            <button
              type="button"
              onClick={() => {
                if (overlayText.trim()) {
                  addOverlay('text', overlayText.trim());
                  setOverlayText('');
                  setShowOverlayTextInput(false);
                }
              }}
              className="rounded-xl bg-white px-3 text-xs font-semibold text-black"
            >
              Inserir
            </button>
          </div>
        )}

        {showEmojiPicker && (
          <div className="mb-3">
            <EmojiPicker
              onSelect={(emoji) => {
                if (mode === 'text' && overlays.length === 0 && strokes.length === 0) {
                  setTextContent((t) => `${t}${emoji}`);
                } else {
                  addOverlay('emoji', emoji);
                }
              }}
              onClose={() => setShowEmojiPicker(false)}
            />
          </div>
        )}

        {showFilters && mode === 'media' && (
          <div className="mb-3 space-y-2 rounded-2xl bg-[#1C1C1E] p-3">
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterCss(f.css)}
                  className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium ${
                    filterCss === f.css ? 'bg-white text-black' : 'bg-[#2C2C2E] text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 text-xs text-[#8E8E93]">
              <span>Brilho</span>
              <input
                type="range"
                min={0.6}
                max={1.4}
                step={0.05}
                value={brightness}
                onChange={(e) => setBrightness(Number(e.target.value))}
                className="flex-1 accent-white"
              />
            </div>
          </div>
        )}

        {mode === 'text' && (
          <div className="mb-3 flex items-center gap-2">
            <span className="text-xs text-[#8E8E93]">Fundo:</span>
            {STORY_BG_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setBgColor(hex)}
                className={`h-6 w-6 rounded-full border-2 ${
                  bgColor === hex ? 'border-white' : 'border-white/20'
                }`}
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
        )}

        {mode === 'media' && (
          <input
            type="text"
            value={textContent}
            onChange={(e) => setTextContent(e.target.value)}
            placeholder="Legenda opcional..."
            className="mb-3 min-h-[40px] w-full rounded-xl bg-[#1C1C1E] px-3.5 text-xs text-white placeholder-[#8E8E93] focus:outline-none"
          />
        )}

        {submitting && uploadPct > 0 && uploadPct < 100 && (
          <div className="mb-2 h-1 w-full overflow-hidden rounded-full bg-[#1C1C1E]">
            <div className="h-full bg-white" style={{ width: `${uploadPct}%` }} />
          </div>
        )}

        {error && <p className="mb-2 text-xs text-[#FF6961]">{error}</p>}

        <button
          type="button"
          disabled={submitting}
          onClick={handlePublish}
          className="min-h-[46px] w-full rounded-xl bg-white text-sm font-semibold text-black disabled:opacity-50"
        >
          {submitting ? 'Publicando...' : 'Publicar atualização'}
        </button>
      </div>

      {cameraOpen && (
        <IOSCameraModal
          enableVideo={true}
          initialFacing="environment"
          title="Câmera para Story"
          onCapture={(file) => {
            setCameraOpen(false);
            applyMediaFile(file);
          }}
          onClose={() => setCameraOpen(false)}
        />
      )}
    </div>
  );
}
