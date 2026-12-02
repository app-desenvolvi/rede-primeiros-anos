/* ==========================================================================
   REDE PRIMEIROS ANOS — FORMULÁRIO "QUERO FAZER PARTE"
   Recebe o formulário do site (redeprimeirosanos.com.br), grava cada envio
   numa linha da planilha e manda um e-mail de aviso.

   Este código fica dentro da planilha (Extensões › Apps Script) e é publicado
   como app da Web: Implantar › Nova implantação › App da Web,
   "Executar como: eu" e "Quem pode acessar: qualquer pessoa".
   O endereço que termina em /exec vai em config.js do site, em participar.api.

   Configuração (Configurações do projeto › Propriedades do script):
   - EMAIL_AVISO: e-mail que recebe o aviso de cada envio (vários, separados por vírgula).
                  Vazio = o envio é gravado na planilha, sem e-mail.
   - ABA:         nome da aba onde os envios são gravados (padrão: Interessados).
   ========================================================================== */

/* Campos aceitos, na ordem das colunas. "titulo" é o cabeçalho da planilha. */
const CAMPOS = [
  { chave: 'nome',         titulo: 'NOME',                     max: 120, obrig: true },
  { chave: 'email',        titulo: 'E-MAIL',                   max: 120, obrig: true, tipo: 'email' },
  { chave: 'whatsapp',     titulo: 'WHATSAPP',                 max: 20,  obrig: true, tipo: 'telefone' },
  { chave: 'cidade',       titulo: 'CIDADE',                   max: 80,  obrig: true },
  { chave: 'uf',           titulo: 'UF',                       max: 2,   obrig: true, tipo: 'uf' },
  { chave: 'profissao',    titulo: 'PROFISSÃO E ESPECIALIDADE', max: 150, obrig: true },
  { chave: 'registro',     titulo: 'REGISTRO PROFISSIONAL',    max: 60,  obrig: true },
  { chave: 'tempo',        titulo: 'TEMPO DE ATUAÇÃO',         max: 30,  obrig: true },
  { chave: 'trajetoria',   titulo: 'TRAJETÓRIA',               max: 1200, obrig: true },
  { chave: 'contribuicao', titulo: 'COMO PODE CONTRIBUIR',     max: 1200, obrig: true },
  { chave: 'redes',        titulo: 'INSTAGRAM OU SITE',        max: 150, obrig: false }
];
const COLUNAS_EXTRA = ['DATA', 'LGPD', 'STATUS', 'ORIGEM'];
const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');

function doGet() {
  return resposta_({ ok: true, servico: 'rede-faca-parte' });
}

function doPost(e) {
  try {
    const corpo = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (corpo.acao !== 'participar') return resposta_({ ok: false, erro: 'Pedido inválido.' });
    const d = corpo.dados || {};

    // campo isca: pessoas não veem; robôs costumam preencher
    if (String(d.site || '').trim()) return resposta_({ ok: true });

    const limpo = {};
    const erros = [];
    CAMPOS.forEach(function (c) {
      let v = sanear_(d[c.chave], c.max);
      if (c.tipo === 'email') v = v.toLowerCase();
      if (c.tipo === 'telefone') v = v.replace(/\D/g, '');
      if (c.tipo === 'uf') v = v.toUpperCase();
      if (c.obrig && !v) erros.push(c.chave);
      else if (v && c.tipo === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) erros.push(c.chave);
      else if (v && c.tipo === 'telefone' && !/^\d{10,11}$/.test(v)) erros.push(c.chave);
      else if (v && c.tipo === 'uf' && UFS.indexOf(v) < 0) erros.push(c.chave);
      limpo[c.chave] = v;
    });
    if (d.aceite !== true) erros.push('aceite');
    if (erros.length) return resposta_({ ok: false, erro: 'Confira os campos destacados.', campos: erros });

    // evita envios repetidos do mesmo e-mail em poucos minutos
    const cache = CacheService.getScriptCache();
    const chaveCache = 'participar_' + Utilities.base64EncodeWebSafe(limpo.email);
    if (cache.get(chaveCache)) return resposta_({ ok: true, repetido: true });

    gravar_(limpo, sanear_(corpo.origem, 200));
    cache.put(chaveCache, '1', 600);
    avisar_(limpo);
    return resposta_({ ok: true });
  } catch (err) {
    console.error(err);
    return resposta_({ ok: false, erro: 'Não foi possível registrar agora. Tente de novo em alguns minutos.' });
  }
}

/* grava uma linha, encontrando as colunas pelo cabeçalho (não pela posição) */
function gravar_(dados, origem) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const planilha = SpreadsheetApp.getActiveSpreadsheet();
    const nomeAba = PropertiesService.getScriptProperties().getProperty('ABA') || 'Interessados';
    const aba = planilha.getSheetByName(nomeAba) || planilha.insertSheet(nomeAba);
    const titulos = COLUNAS_EXTRA.slice(0, 1).concat(CAMPOS.map(function (c) { return c.titulo; }), COLUNAS_EXTRA.slice(1));

    let cabecalho = aba.getLastColumn() ? aba.getRange(1, 1, 1, aba.getLastColumn()).getValues()[0] : [];
    cabecalho = cabecalho.map(function (h) { return String(h).toUpperCase().trim(); });
    const faltando = titulos.filter(function (t) { return cabecalho.indexOf(t) < 0; });
    if (faltando.length) {
      aba.getRange(1, cabecalho.length + 1, 1, faltando.length).setValues([faltando]).setFontWeight('bold');
      cabecalho = cabecalho.concat(faltando);
      aba.setFrozenRows(1);
    }

    const valores = {};
    CAMPOS.forEach(function (c) { valores[c.titulo] = dados[c.chave]; });
    valores['DATA'] = new Date();
    valores['LGPD'] = 'Autorizado';
    valores['STATUS'] = 'Novo';
    valores['ORIGEM'] = origem;

    const linha = cabecalho.map(function (h) { return h in valores ? valores[h] : ''; });
    aba.getRange(aba.getLastRow() + 1, 1, 1, linha.length).setValues([linha]);
  } finally {
    lock.releaseLock();
  }
}

/* e-mail de aviso para quem faz a triagem */
function avisar_(d) {
  const para = String(PropertiesService.getScriptProperties().getProperty('EMAIL_AVISO') || '').trim();
  if (!para) { console.warn('EMAIL_AVISO não configurado: envio gravado sem aviso por e-mail.'); return; }
  const linhas = CAMPOS.map(function (c) {
    const v = c.tipo === 'telefone' ? formatarTelefone_(d[c.chave]) : d[c.chave];
    return '<tr><td style="padding:4px 12px 4px 0;color:#40557A;vertical-align:top"><b>' + html_(c.titulo) +
      '</b></td><td style="padding:4px 0;white-space:pre-wrap">' + html_(v || '—') + '</td></tr>';
  }).join('');
  MailApp.sendEmail({
    to: para,
    replyTo: d.email,
    subject: 'Rede Primeiros Anos: ' + d.nome + ' quer fazer parte (' + d.profissao + ')',
    htmlBody: '<p>Um profissional preencheu o formulário "Quero fazer parte" no site da Rede.</p>' +
      '<table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px">' + linhas + '</table>' +
      '<p style="color:#40557A;font-size:12px">O envio também está na planilha, na aba de interessados.</p>'
  });
}

function sanear_(v, max) {
  let s = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (max) s = s.slice(0, max);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // impede que o texto vire fórmula na planilha
  return s;
}

function html_(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function formatarTelefone_(t) {
  const n = String(t || '').replace(/\D/g, '');
  if (n.length === 11) return '(' + n.slice(0, 2) + ') ' + n.slice(2, 7) + '-' + n.slice(7);
  if (n.length === 10) return '(' + n.slice(0, 2) + ') ' + n.slice(2, 6) + '-' + n.slice(6);
  return n;
}

function resposta_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
