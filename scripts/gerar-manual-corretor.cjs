// Gera o PDF do manual do corretor: node scripts/gerar-manual-corretor.cjs (usa o Chrome instalado).
// Fonte: docs/manual-corretor/manual-corretor.md. Saídas: docs/manual-corretor/Manual do Corretor - MeMude.pdf e public/manual-do-corretor.pdf
const fs = require('fs'); const path = require('path');
const repo = path.resolve(__dirname, '..');
const saida = path.join(require('os').tmpdir(), 'manual-corretor.html');
const md = fs.readFileSync(path.join(repo, 'docs/manual-corretor/manual-corretor.md'), 'utf8').replace(/\r\n/g, '\n');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inl = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/"([^"]+)"/g, '“$1”');
const linhas = md.split('\n');
let titulo = ''; const secoes = []; let atual = null;
for (const l of linhas) {
  if (l.startsWith('# ')) { titulo = l.slice(2); continue; }
  if (l.startsWith('## ')) { atual = { titulo: l.slice(3), linhas: [] }; secoes.push(atual); continue; }
  if (atual) atual.linhas.push(l); else (secoes.intro ??= []).push(l);
}
function blocos(ls) {
  let html = ''; let i = 0;
  const lista = (ord) => {
    let h = ord ? '<ol>' : '<ul>';
    while (i < ls.length && (ord ? /^\d+\. /.test(ls[i]) : /^- /.test(ls[i]))) {
      let item = ls[i].replace(ord ? /^\d+\. / : /^- /, ''); i++;
      // continuação (linha indentada que não é sublista)
      while (i < ls.length && /^\s{2,}\S/.test(ls[i]) && !/^\s+- /.test(ls[i])) { item += ' ' + ls[i].trim(); i++; }
      let sub = '';
      if (i < ls.length && /^\s+- /.test(ls[i])) {
        sub = '<ul>';
        while (i < ls.length && /^\s+- /.test(ls[i])) { sub += `<li>${inl(ls[i].replace(/^\s+- /, ''))}</li>`; i++; }
        sub += '</ul>';
      }
      h += `<li>${inl(item)}${sub}</li>`;
    }
    return h + (ord ? '</ol>' : '</ul>');
  };
  while (i < ls.length) {
    const l = ls[i];
    if (!l.trim() || l.trim() === '---') { i++; continue; }
    if (/^\d+\. /.test(l)) { html += lista(true); continue; }
    if (/^- /.test(l)) { html += lista(false); continue; }
    if (l.startsWith('> ')) {
      const p = []; while (i < ls.length && ls[i].startsWith('> ')) { p.push(inl(ls[i].slice(2))); i++; }
      html += `<aside class="nota">${p.join('<br>')}</aside>`; continue;
    }
    const p = []; while (i < ls.length && ls[i].trim() && !/^(\d+\. |- |> |---)/.test(ls[i])) { p.push(inl(ls[i].trim())); i++; }
    html += `<p>${p.join(' ')}</p>`;
  }
  return html;
}
const logo = fs.readFileSync(path.join(repo, 'src/assets/memude-logotipo.svg'), 'utf8');
const fonte = (f) => 'file:///' + path.join(repo, 'node_modules/@fontsource-variable/plus-jakarta-sans/files', f).replace(/\\/g, '/');
const sumario = secoes.map((s) => `<li>${inl(s.titulo.replace(/^\d+\.\s*/, ''))}</li>`).join('');
const corpo = secoes.map((s) => {
  const m = s.titulo.match(/^(\d+)\.\s*(.*)$/);
  return `<section><h2>${m ? `<span class="num">${m[1]}</span>` : ''}<span>${inl(m ? m[2] : s.titulo)}</span></h2>${blocos(s.linhas)}</section>`;
}).join('\n');
const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Manual do Corretor — MeMude</title>
<style>
@font-face{font-family:'Jakarta';src:url('${fonte('plus-jakarta-sans-latin-wght-normal.woff2')}') format('woff2');font-weight:200 800;unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:'Jakarta';src:url('${fonte('plus-jakarta-sans-latin-ext-wght-normal.woff2')}') format('woff2');font-weight:200 800;unicode-range:U+0100-02AF,U+0304,U+0308,U+0329,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}
@page{size:A4;margin:18mm 17mm 20mm;@bottom-left{content:'me mude | CORRETOR · Manual do corretor';font:600 8pt Jakarta,sans-serif;color:#6B6385}@bottom-right{content:counter(page);font:700 8pt Jakarta,sans-serif;color:#422F91}}
@page :first{margin:0;@bottom-left{content:none}@bottom-right{content:none}}
*{box-sizing:border-box}
body{font-family:Jakarta,'Segoe UI',sans-serif;color:#1E1640;font-size:10.5pt;line-height:1.55;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.capa{height:297mm;width:210mm;background:#F5F3FA;display:flex;flex-direction:column;justify-content:space-between;padding:26mm 22mm;page-break-after:always;position:relative;overflow:hidden}
.capa .logo{width:62mm}.capa .logo svg{width:100%;height:auto}
.capa .faixa{position:absolute;right:-30mm;top:95mm;width:120mm;height:120mm;border-radius:50%;background:#EEEAF8}
.capa h1{font-size:34pt;line-height:1.08;margin:0 0 6mm;font-weight:800;letter-spacing:-.02em;position:relative}
.capa h1 em{font-style:normal;color:#D41F58}
.capa .sub{font-size:13pt;color:#6B6385;max-width:125mm;position:relative}
.capa .rodape{display:flex;justify-content:space-between;font-size:9pt;color:#6B6385;font-weight:600;position:relative}
.capa .selo{display:inline-block;background:#422F91;color:#fff;font-weight:800;font-size:9pt;letter-spacing:.08em;padding:2mm 4mm;border-radius:99px;margin-bottom:8mm}
.sumario{page-break-after:always}
.sumario h2{font-size:18pt;margin:0 0 6mm}
.sumario ol{columns:2;column-gap:12mm;padding-left:6mm;font-weight:600;font-size:11pt}
.sumario li{margin:0 0 3mm;padding-left:1mm}.sumario li::marker{color:#422F91;font-weight:800}
.sumario .intro{background:#EEEAF8;border-radius:16px;padding:6mm 7mm;margin-top:10mm;font-size:11pt}
section{break-inside:auto;margin:0 0 9mm}
h2{display:flex;align-items:center;gap:3.5mm;font-size:16pt;font-weight:800;letter-spacing:-.01em;margin:0 0 4mm;color:#1E1640;break-after:avoid}
h2 .num{flex:none;display:inline-flex;align-items:center;justify-content:center;width:9mm;height:9mm;border-radius:99px;background:#422F91;color:#fff;font-size:11pt}
p{margin:0 0 3mm}
ul,ol{margin:0 0 3.5mm;padding-left:6mm}li{margin:0 0 1.6mm}li::marker{color:#422F91;font-weight:700}
ul ul{margin:1.5mm 0 0}
strong{font-weight:700;color:#1E1640}
.nota{background:#FFF1D6;color:#5c3800;border-radius:14px;padding:4mm 5mm;margin:0 0 4mm;font-size:9.8pt;break-inside:avoid}
</style></head><body>
<div class="capa"><div class="faixa"></div>
  <div class="logo">${logo}</div>
  <div><div class="selo">APP DO CORRETOR</div><h1>Manual do<br><em>Corretor</em></h1>
  <p class="sub">${inl((secoes.intro || []).filter((x) => x.trim() && x.trim() !== '---').join(' '))}</p></div>
  <div class="rodape"><span>me mude | CORRETOR</span><span>Versão de dezembro de 2026</span></div>
</div>
<div class="sumario"><h2>O que tem neste manual</h2><ol>${sumario}</ol>
<div class="intro"><strong>Em uma frase:</strong> a MeMude manda o cliente, você aceita o chamado, conversa pelo WhatsApp da MeMude dentro do app, faz a visita e conta como foi. O resto o app organiza para você.</div></div>
${corpo}
</body></html>`;
fs.writeFileSync(saida, html); console.log('ok', secoes.length, titulo);

// Imprime em PDF com o Chrome sem interface
const { execFileSync } = require('child_process');
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  .find((c) => fs.existsSync(c));
if (!chrome) { console.error('Chrome não encontrado'); process.exit(1); }
const pdf = path.join(repo, 'docs/manual-corretor/Manual do Corretor - MeMude.pdf');
execFileSync(chrome, ['--headless=new', '--disable-gpu', '--no-pdf-header-footer', '--allow-file-access-from-files',
  `--user-data-dir=${path.join(require('os').tmpdir(), 'chrome-manual')}`, `--print-to-pdf=${pdf}`, 'file:///' + saida.split(path.sep).join('/')], { stdio: 'ignore' });
fs.copyFileSync(pdf, path.join(repo, 'public/manual-do-corretor.pdf'));
console.log('PDF gerado:', pdf);
