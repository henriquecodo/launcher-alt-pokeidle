/**
 * Roda dentro de cada conta (<webview>), antes dos scripts do jogo.
 *  - Aplica as preferências do launcher (Modo otimizado e Night Mode sempre; som só ao abrir).
 *  - Limita a animação a 30 FPS (opcional) e desliga o pop-up (Picture-in-Picture).
 *  - Mantém a conta logada entre aberturas do launcher (cópia de segurança da sessão).
 *  - Recupera sozinho quando o captcha do login falha.
 *  - Mede o pulso da conexão com o servidor e aceita um "cutucão" de reconexão do launcher.
 *  - Informa ao launcher XP, nick, nível, automações, cena, conexão e se você está mexendo na conta (só leitura).
 */
const { ipcRenderer, webFrame } = require('electron');

let prefs = { force: {}, once: {} };
try { prefs = { ...prefs, ...ipcRenderer.sendSync('game:prefs') }; } catch {}

// ---------- Ajustes na página do jogo (rodam no mundo da página, antes do jogo) ----------
webFrame.executeJavaScript(`(() => {
  // Sem "pop-up": o Picture-in-Picture derrubava a janela do launcher. A versão de documento é
  // desligada no main.js; aqui some a de vídeo. Sem as duas, o jogo usa o cartão na própria página.
  try { Object.defineProperty(Document.prototype, 'pictureInPictureEnabled', { get: () => false, configurable: true }); } catch {}
  try { HTMLVideoElement.prototype.requestPictureInPicture = () => Promise.reject(new DOMException('Indisponível no launcher', 'NotSupportedError')); } catch {}

  // Pulso da conexão: o farm roda no servidor enquanto o WebSocket do jogo estiver vivo. Aqui só
  // anotamos (no <html>, no máximo a cada 5 s) quando chegou a última mensagem do servidor e se o
  // socket está aberto — nada é enviado ou alterado na conexão.
  //
  // Coletor do "Onde caçar?": do welcome guarda só o que o cálculo usa (as hunts, a tabela de tipos,
  // os multiplicadores e as chances de drop) e, do estado do jogador, o nível, a hunt, o tier da
  // Outland, os bônus e os pokémon (stats). Fica em window[Symbol.for('launcher.jogo')], na memória
  // desta conta; o motor (src/game/hunt-engine.js) só roda quando você pede.
  (() => {
    const SYM = Symbol.for('launcher.jogo');
    const fonte = { welcome: null, eu: null, pokemons: new Map() };
    Object.defineProperty(window, SYM, { value: fonte });
    const CAMPOS_EU = ['nick', 'level', 'activeId', 'huntSlug', 'outlandTier', 'loja', 'guildBonusPct', 'diaSazonal', 'evento', 'balls', 'gold', 'id', 'xp', 'xpNivel', 'xpProximo'];
    fonte.desvio = 0; // relógio: agora do servidor = Date.now() - desvio
    const pk = (p) => ({ id: p.id, speciesId: p.speciesId, nome: p.nome, level: p.level, stats: p.stats, ivs: p.ivs, tipos: p.tipos });
    const marcar = () => {
      const h = document.documentElement;
      if (!h || !fonte.eu) return;
      h.dataset.lHunt = fonte.eu.huntSlug || '';
      h.dataset.lNick = fonte.eu.nick || '';
      // XP do nível em números (a barra do jogo, desde a v1.563, mostra só a porcentagem): "dentro/faixa"
      const e = fonte.eu;
      if (e.xp != null && e.xpProximo != null) h.dataset.lXp = Math.max(0, (+e.xp || 0) - (+e.xpNivel || 0)) + '/' + Math.max(1, (+e.xpProximo || 0) - (+e.xpNivel || 0));
    };
    function aplicarEstado(e) {
      if (e.cheio || !fonte.eu) { fonte.eu = {}; fonte.pokemons = new Map(); }
      for (const k of CAMPOS_EU) if (k in e) fonte.eu[k] = e[k];
      if ('guild' in e) fonte.eu.guild = e.guild ? { boostAte: e.guild.boostAte } : null;
      if (e.servidorAgora) fonte.desvio = Date.now() - e.servidorAgora;
      for (const p of e.pokemons || []) fonte.pokemons.set(p.id, pk(p));
      for (const p of e.pkMud || []) fonte.pokemons.set(p.id, pk(p));
      for (const x of e.pkFora || []) fonte.pokemons.delete(typeof x === 'object' && x ? x.id : x);
      marcar();
    }
    function aoWelcome(w) {
      fonte.welcome = {
        hunts: (w.hunts || []).map((h) => ({ slug: h.slug, nome: h.nome, area: h.area, regiao: h.regiao, nivel: h.nivel,
          especies: (h.especies || []).map((e) => ({ pokeId: e.pokeId, pontos: e.pontos })) })),
        tabelaTipos: w.tabelaTipos, ampliacaoHunt: w.ampliacaoHunt, multHpSelvagem: w.multHpSelvagem, multDanoSelvagem: w.multDanoSelvagem,
        tiposBoost: w.tiposBoost, outlandTiers: w.outlandTiers, chanceBossToken: w.chanceBossToken, economia: w.economia,
        casas: { fragmento: w.casas && w.casas.fragmento }, bicicletas: { fragmento: w.bicicletas && w.bicicletas.fragmento },
        shinyStone: { chanceDrop: w.shinyStone && w.shinyStone.chanceDrop },
        // Caça shiny: a chance por arremesso, a régua de captura, as bolas e quem tem forma shiny (só o dex).
        chanceShiny: w.chanceShiny, captura: w.captura, shinyDex: Object.keys(w.shinyLooks || {}),
        catalogoBolas: (w.catalogoBolas || []).map((b) => ({ id: b.id, nome: b.nome, catchRate: b.catchRate, compravel: b.compravel, priceGold: b.priceGold })),
        shinyStoneFragId: w.shinyStone && w.shinyStone.fragmentoId,
        // RMT: o catálogo de itens que se vendem no Mercado da Comunidade (id, nome, categoria).
        mercadoCatalogo: ((w.mercado && w.mercado.catalogo) || []).map((i) => ({ id: i.id, nome: i.nome, categoria: i.categoria })),
      };
      if (w.estado) aplicarEstado(Object.assign({}, w.estado, { cheio: true }));
    }
    // RMT aberto: o servidor manda, por item, o menor anúncio em moedas e em Gemas (resumo) e a média
    // paga nos últimos 7 dias com as unidades vendidas (medias). Junta o que chegar (cada categoria
    // vem num pedido) e marca a hora, para o launcher saber que há preços novos.
    // Também guarda a última vitrine de anúncios (por tipo), o histórico global de vendas e os eventos
    // de compra e de sorteio — o "Gold → Gemas", o acompanhamento do mercado e o sniper leem daqui.
    fonte.mercado = { resumo: {}, medias: {}, em: 0, mediasEm: 0, resumoEm: 0, vitrine: {}, itemLinhas: {}, hist: [], histEm: 0 };
    let itensDoLauncherEm = 0; // o launcher pediu market.itens: não é você abrindo o RMT
    fonte.eventos = [];
    const chavesHist = new Set();
    let seqEvento = 0;
    function guardarEvento(e) {
      fonte.eventos.push(Object.assign({ em: Date.now(), seq: ++seqEvento }, e));
      if (fonte.eventos.length > 80) fonte.eventos.splice(0, fonte.eventos.length - 80);
    }
    function aoMercado(m) {
      const merc = fonte.mercado;
      // Vendedores de um item (pedido pelo sniper ou por você): os anúncios, com id, preço e trava.
      if (m.aba === 'item' && Array.isArray(m.linhas)) {
        merc.itemLinhas[m.itemId + ':' + (m.moeda || 'gold')] = { em: Date.now(), itemId: m.itemId, moeda: m.moeda || 'gold', linhas: m.linhas };
        return;
      }
      if (m.aba === 'vitrine' && Array.isArray(m.linhas)) {
        const tipo = m.tipoPedido || (m.linhas[0] && m.linhas[0].tipo) || 'pokemon';
        merc.vitrine[tipo] = { em: Date.now(), linhas: m.linhas };
        return;
      }
      if (m.aba === 'historicoGlobal' && Array.isArray(m.linhas)) {
        for (const l of m.linhas) {
          const k = [l.id, l.em, l.bruto, l.comprador].join('|');
          if (chavesHist.has(k)) continue;
          chavesHist.add(k);
          merc.hist.push(l);
        }
        if (merc.hist.length > 3000) { merc.hist.splice(0, merc.hist.length - 3000); }
        if (chavesHist.size > 6000) chavesHist.clear();
        merc.histEm = Date.now();
        return;
      }
      // Médias de 7 dias de todos os itens (pedidas pelo acompanhamento do mercado): só guarda.
      if (m.aba === 'medias' && m.medias) { Object.assign(merc.medias, m.medias); merc.mediasEm = Date.now(); return; }
      if (m.aba !== 'itens') return;
      if (m.resumo) Object.assign(merc.resumo, m.resumo);
      if (m.medias) Object.assign(merc.medias, m.medias);
      merc.resumoEm = Date.now();
      if (Date.now() - itensDoLauncherEm < 8000) return; // resposta ao sniper: não conta como "RMT aberto"
      merc.em = Date.now();
      if (document.documentElement) document.documentElement.dataset.lMercado = String(merc.em);
    }
    // Compra agendada NA PÁGINA, no relógio do servidor: 1º pedido logo depois do fim da trava do anúncio
    // (compravelEm) e reforços em +0,7 s e +1,5 s só se o jogo ainda não confirmou (entrou no sorteio ou
    // comprou) — tudo dentro dos 3 s do sorteio do jogo. Sem depender do atraso entre o launcher e a conta.
    // O RESULTADO também sai daqui: 9 s depois do 1º pedido a página resume o que o jogo respondeu nessa
    // janela (comprou, entrou e perdeu o sorteio, recusou e por quê, ou nada) num evento só.
    const canceladas = new Set();
    fonte.cancelarCompra = function (id) { canceladas.add(Number(id)); return true; };
    fonte.agendarCompra = function (msg, liberaServidor, atrasoMs) {
      const id = Number(msg.id);
      const doAnuncio = (e) => e.id == null || Number(e.id) === id;
      const confirmado = (desde) => fonte.eventos.some((e) => e.em >= desde && doAnuncio(e) && (e.k === 'marketComprado' || e.k === 'marketCompradoLote' || (e.k === 'mktSorteio' && (e.fase === 'entrou' || e.fase === 'fim'))));
      const base = Number(liberaServidor) || 0;
      const inicio = base + (fonte.desvio || 0) + (Number(atrasoMs) || 0);
      let primeiro = 0, enviados = 0;
      [0, 700, 1500].forEach((extra, i) => {
        setTimeout(() => {
          if (canceladas.has(id)) return;
          if (i && confirmado(primeiro - 50)) return;
          const ok = fonte.enviar(msg);
          if (ok) enviados++;
          if (!primeiro) primeiro = Date.now();
          guardarEvento({ k: 'launcherPedido', id: id, tentativa: i + 1, ok: ok });
        }, Math.max(0, inicio + extra - Date.now()));
      });
      setTimeout(() => {
        const desde = (primeiro || Date.now()) - 50;
        const evs = fonte.eventos.filter((e) => e.em >= desde && doAnuncio(e) && e.k !== 'launcherPedido' && e.k !== 'launcherResultado');
        const ganhou = evs.find((e) => e.k === 'marketComprado' || (e.k === 'marketCompradoLote' && e.qtd > 0) || (e.k === 'mktSorteio' && e.fase === 'fim' && e.ok));
        const fim = evs.find((e) => e.k === 'mktSorteio' && e.fase === 'fim');
        const entrou = evs.find((e) => e.k === 'mktSorteio' && e.fase === 'entrou');
        const lote = evs.find((e) => e.k === 'marketCompradoLote');
        const erro = evs.find((e) => e.k === 'erro');
        let resultado = 'semResposta', detalhe = '';
        if (canceladas.has(id) && !enviados) resultado = 'cancelado';
        else if (!enviados) { resultado = 'naoEnviou'; detalhe = 'sem conexão ou no freio de envio'; }
        else if (ganhou) { resultado = 'comprou'; detalhe = ganhou.total ? String(ganhou.total) : ''; }
        else if (fim) { resultado = 'perdeu'; detalhe = fim.perdeu ? 'outro jogador levou no sorteio' : (fim.msg || fim.chave || 'recusado no sorteio'); }
        else if (lote) { resultado = 'perdeu'; detalhe = lote.motivo || 'nada comprado no lote'; }
        else if (erro) { resultado = 'recusado'; detalhe = erro.msg || erro.chave || 'erro'; }
        else if (entrou) { resultado = 'sorteio'; detalhe = 'entrou no sorteio, sem resultado ainda'; }
        guardarEvento({ k: 'launcherResultado', id: id, resultado: resultado, detalhe: detalhe, enviados: enviados });
      }, Math.max(0, inicio - Date.now()) + 9000);
      return true;
    };
    const Original = window.WebSocket;
    let atual = null;
    // Envio do launcher pelo MESMO socket do jogo, com freio (no máximo 6 mensagens a cada 3 s), para
    // nunca sobrecarregar o servidor. Só o launcher chama, e só quando você liga uma função dele.
    let proprio = false;
    const enviados = [];
    fonte.usuarioMercadoEm = 0;
    fonte.enviar = function (msg) {
      if (!atual || atual.readyState !== 1) return false;
      const n = Date.now();
      while (enviados.length && n - enviados[0] > 3000) enviados.shift();
      if (enviados.length >= 6) return false;
      enviados.push(n);
      if (msg && msg.t === 'market.itens') itensDoLauncherEm = n;
      proprio = true;
      try { atual.send(JSON.stringify(msg)); } finally { proprio = false; }
      return true;
    };
    function Observado(...args) {
      const ws = new Original(...args);
      try {
        if (new URL(String(args[0]), location.href).host === location.host) {
          atual = ws;
          // Percebe quando VOCÊ está usando o mercado nesta conta (o jogo pediu algo do market):
          // o launcher não faz pedidos de mercado por ela nessa hora, para não mexer na sua tela.
          const envio = ws.send;
          ws.send = function (d) {
            if (!proprio && typeof d === 'string' && d.indexOf('"t":"market') >= 0) fonte.usuarioMercadoEm = Date.now();
            return envio.call(ws, d);
          };
          const h = () => document.documentElement;
          ws.addEventListener('open', () => { if (ws === atual && h()) { h().dataset.lws = Date.now(); h().dataset.lwsOpen = '1'; } });
          ws.addEventListener('message', (ev) => {
            const el = h(); const n = Date.now();
            if (ws === atual && el && n - (+el.dataset.lws || 0) > 5000) el.dataset.lws = n;
            if (ws !== atual || typeof ev.data !== 'string') return;
            const cab = ev.data.slice(0, 40);
            try {
              if (cab.indexOf('"t":"welcome"') >= 0) aoWelcome(JSON.parse(ev.data));
              else if (cab.indexOf('"t":"estado"') >= 0) { const m = JSON.parse(ev.data); if (m.estado) aplicarEstado(m.estado); }
              else if (cab.indexOf('"t":"market"') >= 0) aoMercado(JSON.parse(ev.data));
              else if (ev.data.indexOf('"k":"market') >= 0 || ev.data.indexOf('"k":"mktSorteio"') >= 0) {
                const m = JSON.parse(ev.data);
                if (m.t === 'batalha') for (const e of m.ev || []) {
                  if (e && (e.k === 'mktSorteio' || String(e.k).indexOf('market') === 0)) {
                    guardarEvento({ k: e.k, id: e.id != null ? e.id : e.anuncioId, fase: e.fase, ok: e.ok, perdeu: e.perdeu, msg: e.msg, chave: e.chave, motivo: e.motivo, descricao: e.descricao, sorteio: e.sorteio, total: e.total, qtd: e.qtd, pedido: e.pedido, itemId: e.itemId });
                  }
                }
              } else if (ev.data.slice(0, 80).indexOf('"t":"erro"') >= 0) {
                const m = JSON.parse(ev.data);
                guardarEvento({ k: 'erro', msg: m.msg || m.codigo || m.erro, chave: m.chave, acao: m.acao, id: m.id });
              }
            } catch (err) {}
          });
          ws.addEventListener('close', () => { if (ws === atual && h()) h().dataset.lwsOpen = '0'; });
        }
      } catch {}
      return ws;
    }
    Observado.prototype = Original.prototype;
    for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) Observado[k] = Original[k];
    window.WebSocket = Observado;
  })();

  // Animação a 30 FPS: o jogo move tudo pelo tempo entre quadros, então desenhar metade dos
  // quadros não muda a caça — só corta pela metade o custo de desenhar a cena.
  if (${!!prefs.fps30}) {
    const raf = window.requestAnimationFrame.bind(window);
    const caf = window.cancelAnimationFrame.bind(window);
    const SLOT = 1000 / 30;
    let servedT = -1, servedSlot = -1, seq = 0;
    const live = new Map(); // id nosso -> id real do navegador
    window.requestAnimationFrame = (cb) => {
      const id = ++seq;
      const tick = (t) => {
        const slot = Math.floor(t / SLOT);
        if (t === servedT || slot !== servedSlot) { // todos os pedidos do mesmo quadro saem juntos
          servedT = t; servedSlot = slot; live.delete(id); cb(t);
        } else {
          live.set(id, raf(tick));
        }
      };
      live.set(id, raf(tick));
      return id;
    };
    window.cancelAnimationFrame = (id) => { const real = live.get(id); if (real !== undefined) caf(real); live.delete(id); };
  }
})()`);

// ---------- Preferências do jogo ----------
// O jogo lê as preferências do localStorage a cada uso ("1"/"0").
function applyOnce(map) {
  try { for (const [k, v] of Object.entries(map || {})) localStorage.setItem(k, v); } catch {}
}
function enforcePrefs() {
  try {
    for (const [k, v] of Object.entries(prefs.force)) if (localStorage.getItem(k) !== v) localStorage.setItem(k, v);
  } catch {}
  // Night Mode é uma classe no <html>; garante mesmo se algo do jogo desligar.
  const html = document.documentElement;
  if (html && prefs.force['cfg-night'] === '1' && !html.classList.contains('night-mode')) html.classList.add('night-mode');
}
// Mudanças pedidas pelo launcher com a conta aberta (ex.: som): aplicadas uma vez, sem insistir.
ipcRenderer.on('prefs', (_e, once) => applyOnce(once));
// "Cutucão": o jogo reconecta na hora quando a rede volta ou a janela ganha foco (ver verificarConexao
// no jogo). Disparar os mesmos eventos faz ele conferir a conexão agora, sem esperar o próximo tique.
ipcRenderer.on('poke', () => { try { dispatchEvent(new Event('online')); dispatchEvent(new Event('focus')); } catch {} });

// ---------- Manter a conta logada ----------
// O jogo guarda o login em localStorage["sessao"] e, ao abrir, confere o token no servidor. Se essa
// conferência falhar por um problema passageiro (rede ainda subindo, Cloudflare), o jogo apaga a sessão
// e pede login de novo. O launcher guarda uma cópia da última sessão válida e a devolve nesses casos.
// A cópia fica só no armazenamento desta conta, no seu computador — igual ao que o jogo já guarda.
const SESSION = 'sessao';
const BACKUP = '__launcher_sessao';
const RETRY = '__launcher_retry'; // sessionStorage: tentativas de recuperação nesta abertura
const keepLogin = prefs.keepLogin !== false;
let sawLoggedIn = false;

function restoreSession() {
  try {
    if (!keepLogin) { localStorage.removeItem(BACKUP); return false; }
    const backup = localStorage.getItem(BACKUP);
    if (backup && !localStorage.getItem(SESSION)) { localStorage.setItem(SESSION, backup); return true; }
  } catch {}
  return false;
}
restoreSession();
applyOnce(prefs.once);

// ---------- Aviso de cookies ----------
// O jogo só carrega Google Tag Manager e Meta Pixel se você tocar em "Aceitar" (opt-in). Com
// "Bloquear rastreadores" ligado eles não carregariam de qualquer jeito, então o launcher responde
// "Recusar" — só se você ainda não escolheu nada nesta conta — e a faixa não cobre o rodapé do jogo.
if (prefs.declineCookies) {
  try {
    if (!localStorage.getItem('cookies-consentimento')) {
      localStorage.setItem('cookies-consentimento', JSON.stringify({ escolha: 'recusado', em: Date.now(), v: 1 }));
    }
  } catch {}
}
enforcePrefs();
document.addEventListener('DOMContentLoaded', enforcePrefs);

// Ao "Sair" o jogo apaga a sessão e recarrega na hora. Se a página estava logada e fecha sem sessão,
// foi você quem saiu (ou excluiu a conta): a cópia é descartada para o launcher não relogar sozinho.
window.addEventListener('pagehide', () => {
  try { if (sawLoggedIn && !localStorage.getItem(SESSION)) localStorage.removeItem(BACKUP); } catch {}
});

function retries() {
  try { return JSON.parse(sessionStorage.getItem(RETRY) || '[]').filter((t) => Date.now() - t < 5 * 60e3); } catch { return []; }
}
// Recarrega a conta no máximo 3 vezes a cada 5 min (evita ficar em loop se o problema for outro).
let recovering = false;
function recover() {
  const list = retries();
  if (recovering || list.length >= 3) return;
  recovering = true;
  try { sessionStorage.setItem(RETRY, JSON.stringify([...list, Date.now()])); } catch {}
  setTimeout(() => location.reload(), 2000 + list.length * 4000);
}

function watchSession(loggedIn, loginVisible) {
  if (!keepLogin) return;
  try {
    const cur = localStorage.getItem(SESSION);
    if (loggedIn) {
      sawLoggedIn = true;
      if (cur && cur !== localStorage.getItem(BACKUP)) localStorage.setItem(BACKUP, cur); // acompanha a renovação do token
      try { sessionStorage.removeItem(RETRY); } catch {}
    } else if (sawLoggedIn && !cur) {
      // Estava logada e a sessão sumiu com a página aberta = você saiu da conta. Respeita isso.
      localStorage.removeItem(BACKUP);
      sawLoggedIn = false;
    } else if (!sawLoggedIn && loginVisible && !cur && localStorage.getItem(BACKUP)) {
      // Abriu pedindo login mas existe sessão guardada: o jogo descartou por falha passageira.
      if (restoreSession()) recover();
    }
  } catch {}
}

// ---------- Captcha que falhou ----------
// "Não deu para confirmar que você não é um robô" costuma se resolver recarregando a página.
function captchaFailed(login) {
  if (!login) return false;
  return [...login.querySelectorAll('*')].some(
    (e) => e.children.length === 0 && e.offsetParent !== null && /rob[ôo]/i.test(e.textContent) && /tente|n[ãa]o deu/i.test(e.textContent)
  );
}

// ---------- Você está mexendo nesta conta? ----------
// O launcher nunca recarrega sozinho (atualização preventiva, conta parada) enquanto você usa a conta.
let lastInput = Date.now();
for (const ev of ['pointerdown', 'keydown', 'wheel']) addEventListener(ev, () => (lastInput = Date.now()), { capture: true, passive: true });

// ---------- Medidas para o "Onde caçar?" e a renda da Outland ----------
// A "prancheta" da sessão que o próprio jogo guarda (localStorage "sessao-hunt:<nick>"): abates,
// tempo e drops. O launcher compara duas leituras na MESMA hunt para medir o ritmo real.
function lerSessao() {
  const nick = (document.documentElement.dataset.lNick || '').toLowerCase();
  if (!nick) return null;
  try {
    const s = JSON.parse(localStorage.getItem('sessao-hunt:' + nick) || 'null');
    if (!s) return null;
    return { abates: s.abates | 0, ms: s.ms | 0, xpTreinador: s.xpTreinador || 0, gold: s.gold || 0,
      bossTokens: s.bossTokens | 0, fragChave: s.fragChave | 0, fragShiny: s.fragShiny | 0, fragBicicleta: s.fragBicicleta | 0,
      ossoSacrificio: s.ossoSacrificio | 0, shinies: s.shinies | 0, shiniesVistos: s.shiniesVistos | 0, capturas: s.capturas | 0 };
  } catch { return null; }
}

// ---------- Estado para o launcher ----------
const AUTO_IDS = ['auto-ball-captura', 'auto-ball-sem-parar', 'auto-revive', 'auto-potion', 'auto-voltar-hunt'];

function snapshot() {
  const $ = (id) => document.getElementById(id);
  const txt = (id) => (($(id) || {}).textContent || '').trim();
  const login = $('login');
  const loginVisible = !!(login && login.offsetParent !== null);
  const auto = {};
  for (const id of AUTO_IDS) {
    const el = $(id);
    auto[id] = el ? !!el.checked : null;
  }
  const loggedIn = !loginVisible && !!txt('tr-xp-txt');
  watchSession(loggedIn, loginVisible);
  if (loginVisible && captchaFailed(login)) recover();
  return {
    loggedIn,
    xpText: document.documentElement.dataset.lXp || txt('tr-xp-txt'), // números do servidor; o texto da barra é só o reserva
    nick: txt('tr-nick'),
    level: txt('tr-level'),
    gold: txt('tr-gold'),
    auto,
    eco: document.documentElement.classList.contains('modo-economia'), // Modo Economia (sem cena)
    idleMs: Date.now() - lastInput,
    wsAgo: (() => { const l = +document.documentElement.dataset.lws; return l ? Date.now() - l : null; })(), // ms desde a última mensagem do servidor
    wsOpen: document.documentElement.dataset.lwsOpen === '1',
    tomada: !!(document.getElementById('sessao-tomada') && document.getElementById('sessao-tomada').offsetParent !== null), // conta aberta em outro lugar
    hunt: document.documentElement.dataset.lHunt || null,
    sessao: loggedIn ? lerSessao() : null,
    ultra: (() => { try { return localStorage.getItem('cfg-ultra') === '1'; } catch { return false; } })(), // Modo ULTRA Economia do jogo
    mercadoEm: +document.documentElement.dataset.lMercado || null, // hora dos últimos preços do RMT que o jogo recebeu
  };
}

setInterval(() => {
  enforcePrefs();
  try { ipcRenderer.sendToHost('state', snapshot()); } catch {}
}, 2000);
