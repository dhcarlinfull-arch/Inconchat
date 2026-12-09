// SPIKE: dist -> ../site, preservando a config de API já editada no site.
// Uso:  npm run build:pages
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dist = path.join(root, 'dist');
const site = path.resolve(root, '..', 'site');

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('dist/index.html não existe — rode "npm run build" antes.');
  process.exit(1);
}

// 1. guarda a config atual do site
const siteApi = path.join(site, 'api-origin.js');
const savedApi = fs.existsSync(siteApi) ? fs.readFileSync(siteApi, 'utf8') : null;

// 2. limpa o site (menos a pasta .git, se houver)
fs.mkdirSync(site, { recursive: true });
for (const entry of fs.readdirSync(site)) {
  if (entry === '.git') continue;
  fs.rmSync(path.join(site, entry), { recursive: true, force: true });
}

// 3. copia dist
fs.cpSync(dist, site, { recursive: true });

// 4. devolve a config
if (savedApi !== null) {
  fs.writeFileSync(siteApi, savedApi, 'utf8');
} else if (fs.existsSync(path.join(root, 'public', 'api-origin.js'))) {
  fs.copyFileSync(path.join(root, 'public', 'api-origin.js'), siteApi);
}

// 5. remove link duplicado de manifest no index.html
const indexFile = path.join(site, 'index.html');
let html = fs.readFileSync(indexFile, 'utf8');
const links = [...html.matchAll(/<link[^>]+rel="manifest"[^>]*>/g)];
if (links.length > 1) {
  let kept = false;
  html = html.replace(/<link[^>]+rel="manifest"[^>]*>/g, (tag) => {
    if (!kept) { kept = true; return tag; }
    return '';
  });
  fs.writeFileSync(indexFile, html, 'utf8');
}

// 6. garante _headers/_redirects
const headers = path.join(site, '_headers');
if (!fs.existsSync(headers)) {
  fs.copyFileSync(path.join(root, 'public', '_headers'), headers);
}
const redirects = path.join(site, '_redirects');
if (!fs.existsSync(redirects)) {
  fs.writeFileSync(redirects, '/*    /index.html   200\n', 'utf8');
}

console.log('site/ atualizado a partir de dist/.');
console.log('API atual:', (fs.readFileSync(siteApi, 'utf8').match(/__INCONCHAT_API__\s*=\s*"([^"]*)"/) || [])[1] || '(vazio)');
