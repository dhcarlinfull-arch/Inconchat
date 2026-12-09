import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, Check, CheckCircle2, CloudDownload, Copy, Link2, RefreshCw, Wifi } from 'lucide-react';
import { apiFetch, DEFAULT_CLOUD_RUN_ORIGIN, resolveApiUrl } from '../lib/api.ts';
import { formatConversationDate, formatFileSize } from '../lib/format.ts';

interface CloudflareStatusResponse {
  ready: boolean;
  distReady: boolean;
  directUploadReady?: boolean;
  typescriptFilesFound?: number;
  wranglerFilesFound?: number;
  sizeBytes: number;
  fileCount: number;
  builtAt: string | null;
  backendOrigin: string;
  downloadUrl: string;
  rebuildDownloadUrl: string;
}

interface CloudflareDeployCardProps {
  onFeedback?: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function CloudflareDeployCard({ onFeedback, onError }: CloudflareDeployCardProps) {
  const [status, setStatus] = useState<CloudflareStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [rebuilding, setRebuilding] = useState(false);
  const [testingOnline, setTestingOnline] = useState(false);
  const [onlineState, setOnlineState] = useState<'idle' | 'ok' | 'preview_only' | 'fail'>('idle');
  const [onlineLabel, setOnlineLabel] = useState<string>('');
  const [deployMode, setDeployMode] = useState<'worker' | 'pages'>('worker');
  const [copiedLink, setCopiedLink] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await apiFetch<CloudflareStatusResponse>('/api/cloudflare/status');
      setStatus(res);
    } catch {
      // ignore initial status fetch error
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const publicOrigin = status?.backendOrigin || DEFAULT_CLOUD_RUN_ORIGIN;
  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const isDomainlessCloudflare =
    currentHost.endsWith('.pages.dev') ||
    currentHost.endsWith('.workers.dev') ||
    currentHost.endsWith('.trycloudflare.com');
  const directZipUrl =
    typeof window !== 'undefined' && !isDomainlessCloudflare
      ? `${window.location.origin}/inconchat-cloudflare-pages.zip`
      : `${publicOrigin}/inconchat-cloudflare-pages.zip`;

  const triggerZipDownload = (path: string) => {
    const url = resolveApiUrl(path);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'inconchat-cloudflare-pages.zip';
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleDirectDownload = () => {
    triggerZipDownload('/inconchat-cloudflare-pages.zip');
    onFeedback?.('Download do pacote estático compilado (.zip) iniciado.');
  };

  const handleRebuildAndDownload = async () => {
    setRebuilding(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        directUploadReady?: boolean;
        typescriptFilesFound?: number;
        wranglerFilesFound?: number;
        sizeBytes: number;
        fileCount: number;
        builtAt: string | null;
        backendOrigin: string;
        downloadUrl: string;
      }>('/api/cloudflare/rebuild', { method: 'POST' });
      setStatus({
        ready: true,
        distReady: true,
        directUploadReady: res.directUploadReady ?? true,
        typescriptFilesFound: res.typescriptFilesFound ?? 0,
        wranglerFilesFound: res.wranglerFilesFound ?? 0,
        sizeBytes: res.sizeBytes,
        fileCount: res.fileCount,
        builtAt: res.builtAt,
        backendOrigin: res.backendOrigin,
        downloadUrl: res.downloadUrl,
        rebuildDownloadUrl: '/inconchat-cloudflare-pages.zip?rebuild=1',
      });
      triggerZipDownload(res.downloadUrl);
      onFeedback?.('Pacote estático atualizado (0 TypeScript, 0 Wrangler) e baixado.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Não foi possível gerar o pacote Cloudflare.');
    } finally {
      setRebuilding(false);
    }
  };

  const handleTestOnline = async () => {
    setTestingOnline(true);
    try {
      const checkHealth = async (url: string): Promise<boolean> => {
        try {
          const res = await fetch(url, {
            headers: { 'X-Requested-With': 'INCONCHAT' },
          });
          if (!res.ok) return false;
          const data = (await res.json()) as { ok?: boolean };
          return Boolean(data.ok);
        } catch {
          return false;
        }
      };

      const activeHealthUrl = resolveApiUrl('/api/health');
      const publicHealthUrl = `${publicOrigin}/api/health`;
      const sameTarget = activeHealthUrl === publicHealthUrl;

      const [activeOk, publicOk] = await Promise.all([
        checkHealth(activeHealthUrl),
        sameTarget ? Promise.resolve<boolean | null>(null) : checkHealth(publicHealthUrl),
      ]);

      const resolvedPublicOk = sameTarget ? activeOk : Boolean(publicOk);

      if (activeOk && resolvedPublicOk) {
        setOnlineState('ok');
        setOnlineLabel('Servidor público online e pronto para *.workers.dev e *.pages.dev.');
        onFeedback?.('Conexão online com o servidor verificada.');
      } else if (activeOk && !resolvedPublicOk) {
        setOnlineState('preview_only');
        setOnlineLabel(
          'Servidor ativo do preview está online (OK). O link público (ais-pre) ainda não foi publicado — clique em Share / Deploy no topo do Google AI Studio para ativá-lo para o seu site no Cloudflare.'
        );
        onFeedback?.('Servidor do preview online; publique no Share / Deploy para liberar o link público.');
      } else {
        setOnlineState('fail');
        setOnlineLabel('Não foi possível alcançar o servidor neste instante.');
        onError?.('Falha ao testar servidor.');
      }
    } finally {
      setTestingOnline(false);
    }
  };

  const handleCopyDirectLink = async () => {
    try {
      await navigator.clipboard?.writeText(directZipUrl);
      setCopiedLink(true);
      onFeedback?.('Link direto do pacote (.zip) copiado.');
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      onError?.('Não foi possível copiar o link.');
    }
  };

  const tsCount = status?.typescriptFilesFound ?? 0;
  const wranglerCount = status?.wranglerFilesFound ?? 0;

  return (
    <div className="space-y-4 rounded-2xl border border-black/[0.08] bg-white p-4 text-black dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white">
      <div className="flex items-center gap-3">
        <span className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[12px] bg-gradient-to-br from-[#F38020] to-[#E55300] text-white shadow-sm ring-1 ring-inset ring-white/25">
          <CloudDownload className="h-5 w-5" strokeWidth={2} />
        </span>
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold">Cloudflare Worker e Pages</h3>
          <p className="truncate text-xs text-[#636366] dark:text-[#98989F]">
            {isDomainlessCloudflare
              ? `Rodando online em ${currentHost}`
              : 'Pacote estático leve sem TypeScript e sem Wrangler'}
          </p>
        </div>
      </div>

      <div className="border-t border-black/[0.06] pt-3 dark:border-white/[0.06]">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/[0.05] p-1 dark:bg-[#2C2C2E]">
          <button
            type="button"
            onClick={() => setDeployMode('worker')}
            className={`min-h-[40px] rounded-lg px-2 text-xs font-semibold transition-colors ${
              deployMode === 'worker'
                ? 'bg-white text-black shadow-sm dark:bg-[#1C1C1E] dark:text-white'
                : 'text-[#636366] hover:text-black dark:text-[#98989F] dark:hover:text-white'
            }`}
          >
            <span className="truncate">Worker (Pasta)</span>
          </button>
          <button
            type="button"
            onClick={() => setDeployMode('pages')}
            className={`min-h-[40px] rounded-lg px-2 text-xs font-semibold transition-colors ${
              deployMode === 'pages'
                ? 'bg-white text-black shadow-sm dark:bg-[#1C1C1E] dark:text-white'
                : 'text-[#636366] hover:text-black dark:text-[#98989F] dark:hover:text-white'
            }`}
          >
            <span className="truncate">Pages (.zip)</span>
          </button>
        </div>

        <ol className="mt-3 space-y-1.5 text-xs leading-relaxed text-[#48484A] dark:text-[#D1D1D6]">
          <li>
            <strong>Não envie</strong> o ZIP de 371 arquivos do Google AI Studio (ele contém{' '}
            <span className="font-mono-tabular">wrangler.jsonc</span> e arquivos{' '}
            <span className="font-mono-tabular">.ts</span>).
          </li>
          {deployMode === 'worker' ? (
            <>
              <li>
                1. Baixe o <span className="font-mono-tabular font-semibold text-black dark:text-white">inconchat-cloudflare-pages.zip</span> abaixo.
              </li>
              <li>
                2. <strong>Extraia em uma pasta vazia</strong> — confira que existem apenas{' '}
                <span className="font-mono-tabular font-semibold text-black dark:text-white">
                  {status?.fileCount || 26} arquivos
                </span>{' '}
                (<span className="font-mono-tabular">index.html</span> e pasta{' '}
                <span className="font-mono-tabular">assets</span>).
              </li>
              <li>
                3. Na tela <em>Upload de arquivos estáticos</em> do Worker, arraste só os arquivos dessa pasta e clique em <strong>Implantar</strong>.
              </li>
            </>
          ) : (
            <>
              <li>
                1. Baixe o <span className="font-mono-tabular font-semibold text-black dark:text-white">inconchat-cloudflare-pages.zip</span> abaixo.
              </li>
              <li>
                2. Em <strong>Workers &amp; Pages &gt; Create &gt; Pages &gt; Direct Upload</strong>, arraste o arquivo <span className="font-mono-tabular">.zip</span> direto sem extrair.
              </li>
            </>
          )}
        </ol>
      </div>

      <div className="space-y-2 border-t border-black/[0.06] pt-3 text-xs dark:border-white/[0.06]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[#636366] dark:text-[#98989F]">Auditoria estática</span>
          <span className="font-mono-tabular font-semibold text-[#17823B] dark:text-[#30D158]">
            {loadingStatus
              ? 'Verificando...'
              : `${tsCount} TS · ${wranglerCount} Wrangler · ${status?.fileCount || 0} arquivos`}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[#636366] dark:text-[#98989F]">Tamanho do pacote</span>
          <span className="font-mono-tabular font-semibold">
            {loadingStatus
              ? 'Calculando...'
              : status?.ready
                ? formatFileSize(status.sizeBytes)
                : 'Gerado ao baixar'}
          </span>
        </div>
        {status?.builtAt && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#636366] dark:text-[#98989F]">Última compilação</span>
            <span className="font-mono-tabular">{formatConversationDate(status.builtAt)}</span>
          </div>
        )}
      </div>

      {onlineState !== 'idle' && (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-xl px-3 py-2.5 text-xs font-medium leading-relaxed ${
            onlineState === 'ok'
              ? 'bg-[#34C759]/12 text-[#17823B] dark:text-[#30D158]'
              : onlineState === 'preview_only'
                ? 'bg-[#FF9F0A]/14 text-[#9A5B00] dark:text-[#FFD60A]'
                : 'bg-[#FF453A]/12 text-[#D92D20] dark:text-[#FF453A]'
          }`}
        >
          {onlineState === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : onlineState === 'preview_only' ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{onlineLabel}</span>
        </div>
      )}

      <div className="space-y-2 pt-1">
        <button
          type="button"
          disabled={rebuilding}
          onClick={handleRebuildAndDownload}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-black px-4 text-xs font-semibold text-white transition-transform active:scale-[0.99] disabled:opacity-50 dark:bg-white dark:text-black"
        >
          <RefreshCw className={`h-4 w-4 shrink-0 ${rebuilding ? 'animate-spin' : ''}`} />
          <span className="truncate">
            {rebuilding ? 'Gerando pacote estático...' : 'Atualizar e Baixar Pacote (.zip)'}
          </span>
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleDirectDownload}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-black/[0.06] px-3 text-xs font-semibold text-black hover:bg-black/10 dark:bg-[#2C2C2E] dark:text-white dark:hover:bg-[#3A3A3C]"
          >
            <CloudDownload className="h-4 w-4 shrink-0" />
            <span className="truncate">Baixar Novamente</span>
          </button>

          <button
            type="button"
            disabled={testingOnline}
            onClick={handleTestOnline}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-black/[0.06] px-3 text-xs font-semibold text-black hover:bg-black/10 disabled:opacity-50 dark:bg-[#2C2C2E] dark:text-white dark:hover:bg-[#3A3A3C]"
          >
            <Wifi className="h-4 w-4 shrink-0" />
            <span className="truncate">{testingOnline ? 'Testando...' : 'Testar Online'}</span>
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.06]">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-[#636366] dark:text-[#98989F]">
            <Link2 className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Link direto do pacote compilado</span>
          </p>
          <p className="font-mono-tabular truncate text-[11px] font-medium text-black dark:text-white">
            {directZipUrl}
          </p>
        </div>
        <button
          type="button"
          onClick={handleCopyDirectLink}
          className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-black/[0.06] px-3 text-xs font-semibold text-black hover:bg-black/10 dark:bg-[#2C2C2E] dark:text-white dark:hover:bg-[#3A3A3C]"
        >
          {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copiedLink ? 'Copiado' : 'Copiar'}</span>
        </button>
      </div>
    </div>
  );
}
