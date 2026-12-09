# INCONCHAT — app completo para publicar online

**Esta pasta é o sistema inteiro**: site (React) + servidor (API) + banco de dados + chat em
tempo real (WebSocket) + chamadas. Não é só a "casca" do site — é o app funcionando.

Tudo aqui já foi testado nesta máquina:

- 14/14 testes automáticos passaram
- O servidor sobe em modo produção e abre o app completo em `/`
- `GET /api/health` responde `{"ok":true,...}`
- `manifest.json`, service worker e login funcionando

> **Regra de ouro:** este app **precisa de um servidor Node rodando**. Site estático
> (Netlify Drop, Cloudflare Pages sozinho, GitHub Pages) **não** faz o app funcionar:
> ele abre e trava em "Servidor backend não respondeu". Por isso os caminhos abaixo
> sobem site + servidor juntos.

---

## Qual caminho escolher?

| Caminho | Tempo | Custo | Domínio grátis | Dados (contas/mensagens/fotos) |
|---|---|---|---|---|
| **A. Render (recomendado para hoje)** | 10–15 min | R$ 0 | `https://SEUNOME.onrender.com` | ⚠️ some quando o serviço dorme/reinicia |
| **B. Oracle Cloud Always Free** | 40–60 min | R$ 0 para sempre | `https://SEUNOME.duckdns.org` | ✅ ficam salvos |
| **C. Rodar no PC do trabalho** | 2 min | R$ 0 | `http://localhost:3000` (só nesse PC) | ✅ ficam salvos no PC |

Comece pelo **A** para ver funcionando hoje. Quando quiser usar de verdade (sem perder
dados), migre para o **B** — é o mesmo pacote, só muda onde roda.

---

## Caminho A — Render grátis (10–15 minutos)

Você vai precisar de: conta no GitHub (grátis) e conta no Render (grátis).

### A1. Criar conta no GitHub
1. Abra https://github.com/signup e crie a conta (e-mail + senha).
2. Confirme o e-mail.

### A2. Subir esta pasta para o GitHub (jeito fácil, sem comandos)
1. Instale o **GitHub Desktop**: https://desktop.github.com
2. Abra o GitHub Desktop e faça login com a conta do passo A1.
3. Menu **File → Add local repository…**
4. Escolha **esta pasta** (`inconchat-app`) e clique em **Add**.
5. Clique em **Publish repository** (pode deixar **Public**; nome sugerido: `inconchat`).
6. Pronto: seu código está em `https://github.com/SEUUSUARIO/inconchat`.

> Alternativa por comando: abra o PowerShell nesta pasta e rode
> `.\publicar-no-github.ps1` (precisa do Git e, opcionalmente, do GitHub CLI).

### A3. Publicar no Render
1. Abra https://render.com e clique em **Get Started** → **GitHub**.
2. Autorize o Render a ver seus repositórios.
3. Clique em **New +** → **Blueprint**.
4. Selecione o repositório `inconchat` → **Connect**.
5. O Render lê o `render.yaml` sozinho. Clique em **Apply** / **Create**.
6. Espere o build (5–10 min). Quando ficar **Live**, o endereço aparece no topo:
   algo como `https://inconchat.onrender.com`.
   - Se `inconchat` já estiver em uso, o Render cria `inconchat-xxxx.onrender.com`.
     Use o endereço que ele mostrar.

### A4. Conferir se está tudo certo
No seu PC, nesta pasta:

```powershell
.\testar-online.ps1 -Url https://inconchat.onrender.com
```

Deve aparecer **TUDO CERTO**. Abra o endereço no navegador, crie sua conta e mande
uma mensagem para você mesmo em outra aba/outro celular.

### A5. (Opcional) Ajustar a URL pública
No painel do Render → seu serviço → **Environment** → **Add Environment Variable**:
`APP_URL` = `https://inconchat.onrender.com` → **Save**.
Serve para links internos e notificações. O app já funciona sem isso.

### ⚠️ Limite do plano grátis do Render
- O serviço **dorme** depois de ~15 min sem acesso. A primeira visita demora ~30 s.
- O **disco é temporário**: se reiniciar, contas/mensagens/fotos voltam ao zero.
- Para uso real e definitivo → **Caminho B** (Oracle Free) ou alugar um disco no Render
  (pago).

---

## Caminho B — Oracle Cloud Always Free + DuckDNS (grátis para sempre, com dados salvos)

É o caminho "de verdade": uma máquina sua, ligada 24h, com HTTPS automático e dados
que não somem. Também é o único 100% grátis com persistência.

1. **Conta Oracle Free**: https://www.oracle.com/cloud/free/
   (pede cartão só para conferir identidade; o *Always Free* não cobra).
2. Crie uma instância **VM.Standard.A1.Flex** (ARM, 4 vCPU / 24 GB) ou
   **VM.Standard.E2.1.Micro** (x86, 1 GB), imagem **Ubuntu 22.04**.
3. Na **Security List** da VCN, libere as portas **80** e **443**.
4. Anote o **IP público** da VM.
5. **Domínio grátis** em https://www.duckdns.org:
   - crie um subdomínio (ex.: `inconchat`), cole o IP da VM e clique em *update ip*.
   - você terá `inconchat.duckdns.org`.
6. Envie esta pasta para a VM (no PowerShell, dentro desta pasta):

   ```powershell
   scp -r . ubuntu@IP_DA_VM:~/inconchat
   ```

7. Entre na VM e suba tudo:

   ```bash
   ssh ubuntu@IP_DA_VM
   cd ~/inconchat
   nano .env.production     # ajuste APP_URL e CORS_ORIGIN (veja abaixo)
   nano Caddyfile           # troque api.inconchat.duckdns.org pelo seu nome
   chmod +x deploy-vps.sh && ./deploy-vps.sh
   ```

   Conteúdo sugerido do `.env.production`:

   ```
   PORT=3000
   NODE_ENV=production
   APP_URL=https://inconchat.duckdns.org
   APP_OWNER_EMAIL=seuemail@gmail.com
   VAPID_SUBJECT=mailto:seuemail@gmail.com
   ```

   > Só coloque `CORS_ORIGIN` se o site ficar em **outro** domínio
   > (ex.: front no Cloudflare Pages). Nesse caso use o domínio exato, ex.:
   > `CORS_ORIGIN=https://inconchat.pages.dev`. **Nunca use `*`** — o app usa
   > cookie de sessão e o `*` deixaria qualquer site acessar a conta do usuário.

8. O `deploy-vps.sh` instala o Docker, sobe o app e o Caddy (HTTPS automático).
   Em 1–2 min abra `https://inconchat.duckdns.org` — o certificado é emitido sozinho.

**Guardar os dados para sempre:** o banco e os uploads ficam no volume Docker
`inconchat_data`. Backup:

```bash
sudo docker run --rm -v inconchat_data:/d -v $PWD:/backup alpine \
  tar czf /backup/backup-inconchat.tar.gz -C /d .
```

Se quiser um domínio mais bonito e grátis: `inconchat.is-a.dev`
(https://github.com/is-a-dev/register, leva 1–3 dias) ou `inconchat.eu.org` (semanas).

---

## Caminho C — Rodar agora no PC (para testar ou trabalhar offline)

1. Instale o **Node.js 20+**: https://nodejs.org/pt-br (marque "Add to PATH").
2. Dê **duplo clique** em **`INICIAR-LOCAL.bat`**.
3. O navegador abre em `http://localhost:3000`. Para parar, feche a janela preta.

Se tiver Docker instalado, o **`INICIAR-DOCKER.bat`** faz o mesmo de forma isolada.

> ⚠️ `localhost` só funciona **nesse PC**. Para outra pessoa acessar, use o Caminho A ou B.

---

## Depois de online — como usar

- **Criar conta**: abra o site → *Criar conta* com nome, e-mail e senha.
- **Instalar como app (PWA)**: no Chrome/Edge, ícone de instalar na barra de endereço;
  no iPhone, Safari → Compartilhar → *Adicionar à Tela de Início*.
- **Chamadas de voz/vídeo** usam WebRTC: funcionam melhor em HTTPS (Render/Oracle já dão SSL).
- **Notificações**: permitidas pelo navegador; as chaves VAPID são geradas e salvas sozinhas.

---

## Deu erro? Consulte aqui

| Sintoma | Causa provável | Solução |
|---|---|---|
| "Servidor backend (/api) não respondeu" | O servidor não está rodando, ou você publicou só o site estático | Use este pacote completo (Caminho A/B/C), não só a pasta `site` |
| Render mostra **Build failed** | Repositório sem `Dockerfile`/`render.yaml`, ou build estourou memória | Confirme que subiu **esta pasta inteira** na raiz do repositório |
| Página abre mas login dá erro de **CORS** | Front e back em domínios diferentes e `CORS_ORIGIN` não inclui o front | Use site e servidor no mesmo domínio (pacote completo). Se separar, coloque o domínio exato do front em `CORS_ORIGIN` (nunca `*`) |
| Render "dormiu" e demorou a abrir | Normal no plano free | Aguarde ~30 s; para não dormir → Caminho B |
| Dados sumiram depois de reiniciar | Disco temporário do plano free | Caminho B com volume persistente |
| `https` com aviso de certificado | Caddy ainda emitindo o certificado | Espere 1–2 min; confira se as portas 80/443 estão liberadas |
| `npm install` falha com ERESOLVE | Node antigo (< 20) | Instale Node 20+ ou use o Node portátil |

---

## Atualizar o app depois de mexer no código

```powershell
cd inconchat-app
.\publicar-no-github.ps1     # ou GitHub Desktop: Commit + Push
```

O Render recompila e publica sozinho (autoDeploy ligado no `render.yaml`).
No Oracle: envie a pasta de novo e rode `sudo docker compose up -d --build`.

---

## Segurança — leia antes de divulgar

- O app é público: **qualquer pessoa** que abrir o link pode criar conta.
- O `APP_OWNER_EMAIL` define quem vê as ferramentas de administrador/dono. Coloque o seu.
- Nunca suba `.env`, `.env.production` nem a pasta `data/` para o GitHub (o `.gitignore`
  já bloqueia).
- Faça backup do banco antes de atualizações grandes (comando no Caminho B).

---

## Mapa desta pasta

```
inconchat-app\
  LEIA-PRIMEIRO.md          ← este guia
  render.yaml               ← publica no Render com 1 clique
  INICIAR-LOCAL.bat         ← roda no PC (Windows)
  INICIAR-DOCKER.bat        ← roda no PC com Docker
  testar-online.ps1         ← confere um endereço publicado
  publicar-no-github.ps1    ← sobe esta pasta para o GitHub
  Dockerfile                ← imagem do servidor (Node 22)
  docker-compose.yml        ← app + Caddy (HTTPS) no Oracle/VPS
  Caddyfile                 ← domínio do Caddy (troque o nome)
  .env.production.example   ← modelo de configuração de produção
  deploy-vps.sh             ← instala e sobe na VM Linux
  server.ts / src\ / public\ ← código do servidor e API
  dist\                     ← site já compilado (pronto para servir)
  tests\                    ← testes automáticos (14/14 ok)
```

O `site-cloudflare-pages.zip` (fora desta pasta) é **só o front estático** — útil apenas
se você quiser separar o front (Cloudflare Pages) do back. Nesse caso edite
`api-origin.js` com a URL do servidor. Para começar, **ignore** esse zip.
