import { useEffect, useState } from 'react';
import { Compass, Loader2, MapPin, Navigation, X } from 'lucide-react';

interface LocationShareModalProps {
  onSendLocation: (payload: { lat: number; lng: number; label: string; accuracy?: number }) => Promise<void>;
  onClose: () => void;
}

const PRESET_LOCATIONS = [
  { label: 'São Paulo — Av. Paulista', lat: -23.5614, lng: -46.6559 },
  { label: 'Rio de Janeiro — Copacabana', lat: -22.9712, lng: -43.1822 },
  { label: 'Lisboa — Praça do Comércio', lat: 38.7075, lng: -9.1364 },
];

export function LocationShareModal({ onSendLocation, onClose }: LocationShareModalProps) {
  const [lat, setLat] = useState<number>(-23.5614);
  const [lng, setLng] = useState<number>(-46.6559);
  const [accuracy, setAccuracy] = useState<number | undefined>(undefined);
  const [label, setLabel] = useState('Minha localização atual');
  const [locating, setLocating] = useState(true);
  const [gpsStatus, setGpsStatus] = useState<'loading' | 'ready' | 'manual'>('loading');
  const [gpsHint, setGpsHint] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const requestGps = () => {
    if (!('geolocation' in navigator)) {
      setLocating(false);
      setGpsStatus('manual');
      setGpsHint('Geolocalização indisponível neste navegador. Escolha um ponto ou ajuste as coordenadas.');
      return;
    }

    setLocating(true);
    setGpsStatus('loading');
    setGpsHint(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(Number(pos.coords.latitude.toFixed(6)));
        setLng(Number(pos.coords.longitude.toFixed(6)));
        setAccuracy(Math.round(pos.coords.accuracy));
        setLocating(false);
        setGpsStatus('ready');
      },
      () => {
        setLocating(false);
        setGpsStatus('manual');
        setGpsHint('Permissão de GPS bloqueada ou indisponível. Ajuste o ponto manualmente abaixo.');
      },
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 30_000 }
    );
  };

  useEffect(() => {
    requestGps();
  }, []);

  const handleConfirm = async () => {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    setSending(true);
    try {
      await onSendLocation({
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        label: label.trim() || 'Localização compartilhada',
        accuracy,
      });
      onClose();
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="pb-safe w-full max-w-md overflow-hidden rounded-t-3xl border border-black/10 bg-white text-black shadow-2xl dark:border-white/[0.1] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between border-b border-black/[0.08] px-5 py-4 dark:border-white/[0.08]">
          <div className="flex items-center gap-2">
            <MapPin className="h-4.5 w-4.5" />
            <h3 className="text-base font-semibold">Compartilhar localização</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] text-[#8E8E93] hover:text-black dark:bg-[#1C1C1E] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Minimalist Architectural Coordinate Map Preview */}
          <div
            className="relative flex h-36 flex-col items-center justify-center overflow-hidden rounded-2xl border border-black/10 bg-[#F2F2F7] dark:border-white/[0.08] dark:bg-[#1C1C1E]"
            style={{
              backgroundImage:
                'linear-gradient(to right, rgba(142,142,147,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(142,142,147,0.12) 1px, transparent 1px)',
              backgroundSize: '24px 24px',
            }}
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-black text-white shadow-lg dark:bg-white dark:text-black">
              {locating ? <Loader2 className="h-5 w-5 animate-spin" /> : <MapPin className="h-5 w-5" />}
            </div>
            <p className="font-mono-tabular mt-2 rounded-full bg-white/90 px-3 py-1 text-[11px] font-medium text-black shadow-sm dark:bg-black/80 dark:text-white">
              {lat.toFixed(5)}, {lng.toFixed(5)}
              {accuracy ? ` · ±${accuracy}m` : ''}
            </p>
            <button
              type="button"
              onClick={requestGps}
              className="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-black shadow-sm hover:bg-[#E5E5EA] dark:bg-[#2C2C2E] dark:text-white"
            >
              <Navigation className="h-3 w-3" />
              <span>Atualizar GPS</span>
            </button>
          </div>

          {gpsHint && (
            <p className="rounded-xl bg-[#F2F2F7] px-3 py-2 text-xs text-[#6C6C70] dark:bg-[#1C1C1E] dark:text-[#AEAEB2]">
              {gpsHint}
            </p>
          )}

          {/* Label Input */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#8E8E93]">
              Nome ou ponto de referência
            </label>
            <input
              type="text"
              value={label}
              maxLength={120}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Ex: Minha localização atual"
              className="min-h-[44px] w-full rounded-xl border border-black/10 bg-[#F2F2F7] px-3.5 text-sm text-black placeholder-[#8E8E93] focus:border-black focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white dark:focus:border-white"
            />
          </div>

          {/* Manual Coordinate Override / Presets when GPS unavailable */}
          {gpsStatus !== 'loading' && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-[#8E8E93]">Latitude</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={lat}
                    onChange={(e) => {
                      setLat(Number(e.target.value));
                      setAccuracy(undefined);
                    }}
                    className="font-mono-tabular min-h-[38px] w-full rounded-xl border border-black/10 bg-[#F2F2F7] px-3 text-xs focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#8E8E93]">Longitude</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={lng}
                    onChange={(e) => {
                      setLng(Number(e.target.value));
                      setAccuracy(undefined);
                    }}
                    className="font-mono-tabular min-h-[38px] w-full rounded-xl border border-black/10 bg-[#F2F2F7] px-3 text-xs focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E]"
                  />
                </div>
              </div>

              {gpsStatus === 'manual' && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {PRESET_LOCATIONS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setLat(preset.lat);
                        setLng(preset.lng);
                        setLabel(preset.label);
                        setAccuracy(undefined);
                      }}
                      className="flex items-center gap-1 rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[11px] font-medium text-black hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white dark:hover:bg-[#2C2C2E]"
                    >
                      <Compass className="h-3 w-3 text-[#8E8E93]" />
                      <span>{preset.label.split(' — ')[0]}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={sending || !Number.isFinite(lat) || !Number.isFinite(lng)}
            onClick={handleConfirm}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-black text-sm font-semibold text-white transition-opacity disabled:opacity-50 dark:bg-white dark:text-black"
          >
            <MapPin className="h-4 w-4" />
            <span>{sending ? 'Enviando localização...' : 'Enviar localização'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
