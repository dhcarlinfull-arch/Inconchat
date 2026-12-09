import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Download, FileText, Loader2, X } from 'lucide-react';
import { getMemoryAuthToken } from '../lib/api.ts';
import { formatFileSize } from '../lib/format.ts';
import { fetchAuthorizedMediaUrl } from '../lib/media.ts';

interface DocumentPreviewModalProps {
  file: {
    url: string;
    mime?: string | null;
    name?: string | null;
    size?: number | null;
  };
  onClose: () => void;
}

function isTextDocument(mime?: string | null, name?: string | null): boolean {
  const m = (mime || '').toLowerCase();
  const n = (name || '').toLowerCase();
  if (m.startsWith('text/') || m === 'application/json') return true;
  return n.endsWith('.txt') || n.endsWith('.csv') || n.endsWith('.json') || n.endsWith('.log') || n.endsWith('.md');
}

function isPdfDocument(mime?: string | null, name?: string | null): boolean {
  const m = (mime || '').toLowerCase();
  const n = (name || '').toLowerCase();
  return m === 'application/pdf' || n.endsWith('.pdf');
}

export function DocumentPreviewModal({ file, onClose }: DocumentPreviewModalProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [textBody, setTextBody] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isPdf = isPdfDocument(file.mime, file.name);
  const isText = isTextDocument(file.mime, file.name);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setBlobUrl(null);
    setTextBody(null);

    (async () => {
      try {
        if (isText) {
          const headers: Record<string, string> = {};
          const token = getMemoryAuthToken();
          if (token) headers['Authorization'] = `Bearer ${token}`;
          const res = await fetch(file.url, { credentials: 'include', headers });
          if (!res.ok) throw new Error('Falha ao carregar documento.');
          const txt = await res.text();
          if (!cancelled) setTextBody(txt.slice(0, 200_000));
        } else if (isPdf) {
          const resolved = await fetchAuthorizedMediaUrl(file.url);
          if (!cancelled) setBlobUrl(resolved);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Não foi possível visualizar o arquivo.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [file.url, isPdf, isText]);

  const handleDownload = async () => {
    try {
      const resolved = blobUrl || (await fetchAuthorizedMediaUrl(file.url));
      const a = document.createElement('a');
      a.href = resolved;
      a.download = file.name || 'documento-inconchat';
      a.click();
    } catch {
      setError('Não foi possível baixar o arquivo.');
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white"
      onClick={onClose}
    >
      <header
        onClick={(e) => e.stopPropagation()}
        className="pt-safe flex items-center justify-between gap-3 border-b border-white/[0.1] bg-[#101010] px-4 py-3"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar documento"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-sm font-semibold">{file.name || 'Documento'}</p>
          <p className="font-mono-tabular text-[11px] text-[#8E8E93]">
            {formatFileSize(file.size ?? null)} {file.mime ? `· ${file.mime}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownload}
          aria-label="Baixar documento"
          className="flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-semibold text-black"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Baixar</span>
        </button>
      </header>

      <div
        onClick={(e) => e.stopPropagation()}
        className="flex min-h-0 flex-1 items-center justify-center p-3 sm:p-6"
      >
        {loading ? (
          <div className="flex flex-col items-center gap-2 text-xs text-[#8E8E93]">
            <Loader2 className="h-6 w-6 animate-spin text-white" />
            <span>Carregando visualização...</span>
          </div>
        ) : error ? (
          <div className="max-w-sm rounded-2xl border border-white/10 bg-[#1C1C1E] p-6 text-center">
            <p className="text-sm font-semibold text-[#FF6961]">{error}</p>
            <button
              type="button"
              onClick={handleDownload}
              className="mt-4 min-h-[42px] w-full rounded-xl bg-white text-xs font-semibold text-black"
            >
              Baixar arquivo mesmo assim
            </button>
          </div>
        ) : isPdf && blobUrl ? (
          <iframe
            title={file.name || 'Visualização de PDF'}
            src={blobUrl}
            className="h-full w-full max-w-4xl rounded-2xl border border-white/10 bg-white"
          />
        ) : isText && textBody !== null ? (
          <pre className="font-mono-tabular h-full w-full max-w-3xl overflow-auto whitespace-pre-wrap break-words rounded-2xl border border-white/10 bg-[#1C1C1E] p-4 text-xs leading-relaxed text-white">
            {textBody || '(Arquivo vazio)'}
          </pre>
        ) : (
          <div className="max-w-sm rounded-3xl border border-white/10 bg-[#1C1C1E] p-7 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-black">
              <FileText className="h-6 w-6" />
            </div>
            <p className="truncate text-base font-semibold">{file.name || 'Arquivo anexo'}</p>
            <p className="font-mono-tabular mt-1 text-xs text-[#8E8E93]">
              {formatFileSize(file.size ?? null)} · Visualização rápida indisponível para este formato.
            </p>
            <button
              type="button"
              onClick={handleDownload}
              className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-white text-xs font-semibold text-black"
            >
              <Download className="h-4 w-4" />
              <span>Baixar arquivo</span>
            </button>
          </div>
        )}
      </div>
    </motion.div>
  );
}
