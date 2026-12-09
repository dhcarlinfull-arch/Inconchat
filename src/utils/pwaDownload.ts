export function downloadBetaAppBundle() {
  const htmlContent = `<!DOCTYPE html>
<html lang="pt-BR" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>INCONCHAT Beta Final — Instalador Automático</title>
  <meta name="description" content="Aplicativo oficial INCONCHAT Beta Final" />
  <style>
    body { background: #000; color: #fff; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100vh; margin: 0; padding: 20px; text-align: center; }
    .card { background: #121212; border: 1px solid #222; border-radius: 24px; padding: 32px; max-width: 400px; width: 100%; box-shadow: 0 10px 30px rgba(0,0,0,0.8); }
    h1 { font-size: 20px; margin-bottom: 8px; font-weight: 700; }
    p { color: #8e8e93; font-size: 14px; margin-bottom: 24px; line-height: 1.5; }
    .btn { display: block; width: 100%; background: #20C878; color: #000; font-weight: 700; padding: 14px; border-radius: 14px; text-decoration: none; font-size: 14px; transition: opacity 0.2s; box-sizing: border-box; margin-bottom: 12px; }
    .btn:hover { opacity: 0.9; }
    .btn-secondary { background: #222; color: #fff; border: 1px solid #333; }
  </style>
</head>
<body>
  <div class="card">
    <div style="font-size: 48px; margin-bottom: 16px;">💬</div>
    <h1>INCONCHAT Beta Final</h1>
    <p>Pacote completo oficial pronto para uso em tempo real, chamadas, stories e grupos.</p>
    <a href="https://api.inconchat.duckdns.org" class="btn" target="_blank">Abrir App Online Instantâneo</a>
    <a href="https://api.inconchat.duckdns.org/manifest.json" download="manifest.json" class="btn btn-secondary">Baixar Manifesto PWA</a>
  </div>
</body>
</html>`;

  const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'INCONCHAT-Beta-Instalador.html';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
