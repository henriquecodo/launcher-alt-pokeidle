/**
 * Mercado, Sniper, Pokébolas automáticas e Relatório flutuante.
 *
 * Tudo passa pelas regras do jogo (Termos, seção 5: automação é permitida no jogo e no Mercado, desde
 * que não burle limites, travas e retenções nem sobrecarregue o servidor):
 *  - UMA conta "observadora" pede ao servidor, de tempos em tempos (no mínimo a cada 15 s), os anúncios
 *    mais recentes, o histórico global de vendas e (a cada 10 min) as médias de 7 dias. O próprio jogo
 *    freia o envio (no máximo 6 mensagens a cada 3 s por conta) e a conta em que você estiver usando o
 *    mercado nunca é usada para isso.
 *  - Todo anúncio fica 2 min travado depois de criado; os pedidos de compra dos 3 primeiros segundos
 *    depois da trava entram num sorteio com chance igual para todos. O sniper manda o pedido de cada
 *    conta escolhida dentro dessa janela — o mesmo que um jogador faria clicando na hora certa.
 */
const SYM_JS = "window[Symbol.for('launcher.jogo')]";
const PEDRAS_COMUNS = new Set(['Sun Stone', 'Fire Stone', 'Water Stone', 'Leaf Stone', 'Thunder Stone', 'Ice Stone', 'Punch Stone', 'Venom Stone',
  'Earth Stone', 'Feather Stone', 'Enigma Stone', 'Cocoon Stone', 'Rock Stone', 'Darkness Stone', 'Ancient Stone', 'Metal Stone', 'Heart Stone']);
const HIST_GUARDAR_MS = 48 * 3600e3;
const MEDIAS_CADA_MS = 10 * 60e3;
const HIST_CADA_MS = 60e3;
const LOG_MAX = 300;

const SNIPER_PADRAO = { ligado: false, comprar: false, contas: [true, true, true, true], pokemon: true, itens: true, maxPokemon: 5_000_000, pctMediana: 25, minVendasEspecie: 8,
  descontoItem: 50, minVendasItem: 5, maxOuro: 20_000_000, gemas: false, maxGemas: 50, intervaloS: 8 };
const SNIPER_MIN_S = 5; // a trava de 2 min dos anúncios dá folga; abaixo disso só pesaria no servidor
const BOLA_PADRAO = { ligado: false, bolaId: null, minimo: 300, comprar: 500, contas: [true, true, true, true] };

const merc = {
  hist: new Map(),        // chave → venda compacta { em, tipo, u (preço unitário), q, m (moeda), it (itemId), sp (speciesId), sh (shiny) }
  medias: {}, mediasEm: 0,
  catalogo: new Map(),    // itemId → { nome, categoria }
  bolas: [],              // catalogoBolas do jogo
  especies: {},           // speciesId → nome
  vistos: new Set(),      // anúncios já avaliados pelo sniper
  pendentes: new Map(),   // anúncio → { contas, em, texto, preco, moeda }
  log: [],
  status: { observadora: null, cicloEm: 0, anuncios: 0, aviso: '' },
  cursor: new Map(),      // por conta: { ev, vit: { pokemon, item }, histEm, resumoEm, itemEm }
  resumo: {}, itemPedidoEm: new Map(), paginaExtra: new Set(), voltaSniper: 0,
  ultimoHistPedido: 0, ultimaMediaPedida: 0, salvoEm: 0, bolaEm: new Map(),
};
let painelAba = 'mercado';
let graficoChave = null; // linha da tabela "Agora" aberta no gráfico de preço

// Uma página travada (recarregando, sem memória) pode nunca responder: toda leitura tem tempo limite,
// para o radar e o sniper nunca ficarem presos esperando uma conta.
const LER_LIMITE_MS = 12000;
const jsT = (p, code, ms = LER_LIMITE_MS) => Promise.race([js(p, code), new Promise((r) => setTimeout(() => r(null), ms))]);

// ---------- util ----------
// Completa a configuração com os padrões NO PRÓPRIO objeto (o formulário e o ciclo mexem no mesmo).
function completar(chave, padrao) {
  const c = (cfg[chave] && typeof cfg[chave] === 'object') ? cfg[chave] : (cfg[chave] = {});
  for (const [k, v] of Object.entries(padrao)) if (!(k in c)) c[k] = Array.isArray(v) ? [...v] : v;
  return c;
}
function sniperCfg() {
  const c = cfg.sniper;
  // 1.5.1 guardava "preço até X% da média"; agora é "X% mais barato que o normal" (X = 100 - antigo).
  if (c && typeof c === 'object' && c.descontoItem == null && c.pctItem != null) { c.descontoItem = Math.max(0, 100 - Number(c.pctItem)); delete c.pctItem; }
  return completar('sniper', SNIPER_PADRAO);
}
const bolaCfg = () => completar('autoBola', BOLA_PADRAO);
const nomeConta = (p) => cfg.accounts[p.idx].name;
const hora = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const moedaTxt = (m) => (m === 'orb' ? 'Gemas' : 'moedas');
const precoTxt = (v, m) => (m === 'orb' ? `${num(v)} Gemas` : `${fmt(v)} moedas`);
const mediana = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
const diag = (linha) => { try { window.launcher.diag(linha); } catch {} };

function registrar(e) {
  merc.log.push({ em: Date.now(), ...e });
  if (merc.log.length > LOG_MAX) merc.log.splice(0, merc.log.length - LOG_MAX);
  window.launcher.dadosSalvar('sniper', { log: merc.log });
  if (painelAberto() && (painelAba === 'sniper' || painelAba === 'bolas')) repintarAuto();
}

// ---------- leitura de cada conta (uma chamada por conta por ciclo) ----------
function cursorDe(p) {
  if (!merc.cursor.has(p.idx)) merc.cursor.set(p.idx, { ev: Date.now(), vit: { pokemon: 0, item: 0 }, histEm: 0, resumoEm: 0, itemEm: 0 });
  return merc.cursor.get(p.idx);
}

async function lerConta(p, pedidos = []) {
  const c = cursorDe(p);
  const precisaCatalogo = !merc.catalogo.size || !merc.bolas.length;
  const bruto = await jsT(p, `(() => {
    const f = ${SYM_JS};
    if (!f || !f.eu || !f.enviar) return null;
    const usando = Date.now() - (f.usuarioMercadoEm || 0) < 90000;
    const enviados = [];
    if (!usando) for (const m of ${JSON.stringify(pedidos)}) enviados.push(f.enviar(m));
    const mc = f.mercado || {};
    const vit = {};
    for (const t of ['pokemon', 'item']) { const v = mc.vitrine && mc.vitrine[t]; if (v && v.em > ${JSON.stringify(c.vit)}[t]) vit[t] = v; }
    const porItem = Object.values(mc.itemLinhas || {}).filter((x) => x.em > ${c.itemEm});
    return JSON.stringify({
      usando, usandoHa: Date.now() - (f.usuarioMercadoEm || 0), enviados, desvio: f.desvio || 0, nick: f.eu.nick || '', id: f.eu.id == null ? null : f.eu.id, balls: f.eu.balls || null, gold: f.eu.gold == null ? null : f.eu.gold,
      vitrine: vit, porItem, resumo: mc.resumoEm > ${c.resumoEm} ? mc.resumo : null, resumoEm: mc.resumoEm || 0, hist: mc.histEm > ${c.histEm} ? mc.hist.slice(-400) : null, histEm: mc.histEm || 0,
      medias: mc.mediasEm > ${merc.mediasEm} ? mc.medias : null, mediasEm: mc.mediasEm || 0,
      eventos: (f.eventos || []).filter((e) => e.em > ${c.ev}),
      catalogo: ${precisaCatalogo} && f.welcome ? f.welcome.mercadoCatalogo : null,
      bolas: ${precisaCatalogo} && f.welcome ? f.welcome.catalogoBolas : null,
    });
  })()`);
  if (!bruto) return null;
  let d;
  try { d = JSON.parse(bruto); } catch { return null; }
  // "Você está usando o Mercado do jogo nesta conta" vale 90 s depois do último pedido seu e VENCE SOZINHO,
  // sem precisar de outra leitura (antes, se todas as contas ficassem marcadas, ninguém era lido de novo).
  p.jogo = { id: d.id, nick: d.nick, balls: d.balls, gold: d.gold, desvio: d.desvio, usandoAte: Date.now() + Math.max(0, 90000 - (Number.isFinite(Number(d.usandoHa)) ? Number(d.usandoHa) : 1e9)) };
  if (d.catalogo) for (const i of d.catalogo) merc.catalogo.set(i.id, { nome: i.nome, categoria: i.categoria });
  if (d.bolas) merc.bolas = d.bolas;
  if (d.medias) { merc.medias = d.medias; merc.mediasEm = d.mediasEm; }
  if (d.hist) { c.histEm = d.histEm; guardarHistorico(d.hist); merc.status.radarEm = Date.now(); }
  for (const t of Object.keys(d.vitrine)) c.vit[t] = d.vitrine[t].em;
  if (d.resumo) { c.resumoEm = d.resumoEm; merc.resumo = d.resumo; }
  if (d.porItem.length) c.itemEm = Math.max(...d.porItem.map((x) => x.em));
  if (d.eventos.length) { c.ev = Math.max(...d.eventos.map((e) => e.em)); aoEventos(p, d.eventos); }
  return d;
}

// ---------- histórico de vendas ----------
function guardarHistorico(linhas) {
  for (const l of linhas) {
    if (!l || (l.tipo !== 'item' && l.tipo !== 'pokemon')) continue;
    const q = Number(l.qtd) || 1;
    const u = Number(l.bruto) / q;
    const em = typeof l.em === 'number' ? l.em : Date.parse(l.em);
    if (!(u > 2) || !em) continue; // preço 1 ou 2 = transferência entre contas, não é mercado
    const k = [l.id, em, l.bruto, l.comprador].join('|');
    if (merc.hist.has(k)) continue;
    merc.hist.set(k, { em, tipo: l.tipo, u, q, m: l.moeda === 'orb' ? 'orb' : 'gold', it: l.tipo === 'item' ? idDoItem(l) : null,
      sp: Number(l.ficha?.speciesId) || null, sh: !!l.ficha?.shiny, nome: l.ficha?.nome || l.nome || l.item?.nome || null });
  }
  const limite = Date.now() - HIST_GUARDAR_MS;
  for (const [k, v] of merc.hist) if (v.em < limite) merc.hist.delete(k);
  if (Date.now() - merc.salvoEm > 5 * 60e3) {
    merc.salvoEm = Date.now();
    window.launcher.dadosSalvar('mercado', { hist: [...merc.hist.entries()], especies: merc.especies });
  }
}

const nomeDoItem = (id, alt) => merc.catalogo.get(id)?.nome || alt || `#${id}`;
/** O id do item de um anúncio ou venda: o jogo manda em itemId, na ficha, ou só o nome. */
function idDoItem(a) {
  const id = Number(a.itemId ?? a.ficha?.itemId ?? a.item?.id);
  if (id) return id;
  const nome = a.ficha?.nome || a.nome || a.item?.nome;
  if (!nome) return null;
  for (const [k, v] of merc.catalogo) if (v.nome === nome) return k;
  return null;
}

/** Mediana do preço unitário de uma espécie (mesma moeda e mesmo "shiny") nas vendas guardadas. */
function medianaEspecie(sp, shiny, moeda, antesDe = Infinity) {
  const xs = [];
  for (const v of merc.hist.values()) if (v.tipo === 'pokemon' && v.sp === sp && v.sh === shiny && v.m === moeda && v.em < antesDe) xs.push(v.u);
  return { n: xs.length, med: mediana(xs) };
}

/** O resumo da última hora: por item e por espécie, contra a referência (média de 7 dias / mediana guardada). */
function resumoMercado() {
  const agora = Date.now();
  const hora1 = agora - 3600e3;
  const grupos = new Map();
  let vendas = 0, ouro = 0, gemas = 0;
  for (const v of merc.hist.values()) {
    if (v.em < hora1) continue;
    vendas++;
    if (v.m === 'orb') gemas += v.u * v.q; else ouro += v.u * v.q;
    const chave = v.tipo === 'item' ? `i:${v.it || v.nome}:${v.m}` : `p:${v.sp}:${v.sh ? 1 : 0}:${v.m}`;
    if (!grupos.has(chave)) grupos.set(chave, { chave, tipo: v.tipo, it: v.it, sp: v.sp, sh: v.sh, m: v.m, vendas: 0, unid: 0, precos: [], nome: v.nome });
    const g = grupos.get(chave);
    g.vendas++; g.unid += v.q; g.precos.push(v.u);
  }
  let somaPeso = 0, somaLog = 0;
  const linhas = [...grupos.values()].map((g) => {
    const med1h = mediana(g.precos);
    let ref = null, refTxt = '';
    if (g.tipo === 'item') {
      const md = merc.medias?.[g.it]?.[g.m];
      if (md && md.media > 0 && (md.unidades || 0) >= 3) { ref = md.media; refTxt = 'média 7 dias'; }
    } else {
      const r = medianaEspecie(g.sp, g.sh, g.m, hora1);
      if (r.n >= 8) { ref = r.med; refTxt = `mediana de ${r.n} vendas`; }
    }
    const varPct = ref ? (med1h / ref - 1) * 100 : null;
    if (ref && g.vendas >= 2) { somaPeso += g.vendas; somaLog += g.vendas * Math.log(med1h / ref); }
    const nome = g.tipo === 'item' ? nomeDoItem(g.it, g.nome) : `${merc.especies[g.sp] || g.nome || '#' + g.sp}${g.sh ? ' ✨' : ''}`;
    return { ...g, nome, med1h, ref, refTxt, varPct };
  }).sort((a, b) => b.vendas - a.vendas);
  const indice = somaPeso >= 5 ? (Math.exp(somaLog / somaPeso) - 1) * 100 : null;
  const desde = merc.hist.size ? Math.min(...[...merc.hist.values()].map((v) => v.em)) : null;
  return { vendas, ouro, gemas, linhas, indice, desde, total: merc.hist.size };
}

// ---------- ciclo da conta observadora ----------
const emUso = (p) => (p.jogo?.usandoAte || 0) > Date.now();
/** Por que não há conta para observar (para o painel dizer a verdade). */
function motivoSemObservadora() {
  const on = online().filter((p) => p.ready);
  if (!on.length) return 'nenhuma conta online';
  if (on.every((p) => p.state.tomada)) return 'as contas estão abertas em outro lugar';
  if (on.every((p) => p.state.tomada || emUso(p))) return 'pausado enquanto você usa o Mercado do jogo nas contas (volta 90 s depois de fechar)';
  return 'nenhuma conta livre para observar';
}
function escolherObservadora() {
  const candidatas = online().filter((p) => p.ready && !p.state.tomada && !emUso(p));
  const boas = candidatas.filter((p) => Date.now() - (p.mercFalhaEm || 0) > 60e3); // não respondeu há pouco: tenta outra
  return (boas.length ? boas : candidatas).sort((a, b) => b.idx - a.idx)[0] || null; // de preferência uma alt (a última conta)
}

const pedidoVitrine = (tipo, moeda, ordem = 'recentes', pagina = 0) => ({ t: 'market.listar', tipo, moeda, busca: '', ordem, criterios: [], elementos: [],
  tiposUnidos: tipo === 'pokemon', categoria: '', soShiny: false, soP5: false, soMega: false, soLendario: false, soTmElemental: false, soTmAoe: false,
  semOutland: false, pagina, especieId: 0 });

// Ciclo do SNIPER (a cada N s, padrão 8): pokémon alternando "mais recentes" e "menor preço" (o menor preço
// pega também anúncio antigo que teve o preço baixado — mudar o preço trava de novo por 2 min), itens pelo
// resumo do RMT (o menor anúncio de TODOS os itens numa consulta) e, para os itens baratos, os vendedores.
// Se uma página vier inteira de anúncios novos, a próxima volta também pede a página seguinte.
async function cicloSniper() {
  const s = sniperCfg();
  if (!s.ligado) return;
  const p = escolherObservadora();
  merc.status.observadora = p ? nomeConta(p) : null;
  if (!p) { merc.status.aviso = motivoSemObservadora(); return; }
  const volta = merc.voltaSniper++;
  const pedidos = [];
  if (s.pokemon) {
    const ordens = [['recentes', s.gemas ? '' : 'gold'], ['menor_preco', 'gold'], ...(s.gemas ? [['menor_preco', 'orb']] : [])];
    const [ordem, moeda] = ordens[volta % ordens.length];
    pedidos.push(pedidoVitrine('pokemon', moeda, ordem));
    if (merc.paginaExtra.delete('pokemon')) pedidos.push(pedidoVitrine('pokemon', s.gemas ? '' : 'gold', 'recentes', 1));
  }
  if (s.itens) {
    pedidos.push({ t: 'market.itens', elementos: [], categoria: '' });
    for (const [itemId, moeda] of itensBaratos().slice(0, 2)) {
      pedidos.push({ t: 'market.item', itemId, moeda });
      merc.itemPedidoEm.set(itemId + ':' + moeda, Date.now());
    }
  }
  const d = await lerConta(p, pedidos);
  if (!d) { p.mercFalhaEm = Date.now(); return; }
  merc.status.cicloEm = Date.now();
  merc.status.aviso = '';
  const vitrine = { ...d.vitrine };
  for (const x of d.porItem) vitrine['item:' + x.itemId + ':' + x.moeda] = { linhas: x.linhas.map((a) => ({ ...a, tipo: 'item', itemId: a.itemId ?? x.itemId, moeda: a.moeda ?? x.moeda })) };
  await avaliarVitrine(p, vitrine);
  if (painelAberto() && painelAba === 'sniper') repintarAuto();
}

// Itens cujo MENOR anúncio no resumo do RMT já passa na regra: vale buscar os vendedores (no máximo
// 1 vez a cada 20 s por item).
function itensBaratos() {
  const s = sniperCfg();
  const out = [];
  for (const [idTxt, r] of Object.entries(merc.resumo || {})) {
    const id = Number(idTxt);
    if (PEDRAS_COMUNS.has(nomeDoItem(id))) continue;
    for (const moeda of s.gemas ? ['gold', 'orb'] : ['gold']) {
      const min = Number(moeda === 'orb' ? r?.minOrb : r?.minGold);
      const nr = precoNormalItem(id, moeda);
      if (!(min > 0) || !nr || min > limiteItem(nr.ref, s)) continue;
      if (Date.now() - (merc.itemPedidoEm.get(id + ':' + moeda) || 0) < 20e3) continue;
      out.push([id, moeda]);
    }
  }
  return out;
}

async function cicloMercado() {
  const s = sniperCfg();
  const acompanhar = cfg.mercadoAcompanhar !== false;
  const p = escolherObservadora();
  merc.status.observadora = p ? nomeConta(p) : null;
  if (!p) {
    merc.status.aviso = motivoSemObservadora();
    for (const q of online()) if (q.ready) await lerConta(q); // os resultados das compras e o "em uso" continuam chegando
    autoBolas();
    if (painelAberto()) repintarAuto();
    return;
  }
  const pedidos = [];
  const agora = Date.now();
  if ((acompanhar || s.ligado) && agora - merc.ultimoHistPedido >= HIST_CADA_MS) { pedidos.push({ t: 'market.historicoGlobal', pagina: 0, seq: -7 }); merc.ultimoHistPedido = agora; }
  if ((acompanhar || s.ligado) && agora - merc.ultimaMediaPedida >= MEDIAS_CADA_MS) { pedidos.push({ t: 'market.medias' }); merc.ultimaMediaPedida = agora; }
  const d = await lerConta(p, pedidos);
  if (!d) p.mercFalhaEm = Date.now();
  if (!s.ligado) { merc.status.cicloEm = Date.now(); merc.status.aviso = ''; }
  // As outras contas: só os eventos (resultado das compras) e o estoque de pokébolas.
  for (const q of online()) if (q !== p && q.ready) await lerConta(q);
  if (merc.especiesPedir?.size) await buscarNomesEspecies(p);
  autoBolas();
  if (painelAberto()) repintarAuto();
}

async function buscarNomesEspecies(p) {
  const ids = [...merc.especiesPedir].slice(0, 200);
  merc.especiesPedir.clear();
  await garantirMotor(p);
  const bruto = await jsT(p, `window.__launcherHunt.nomesEspecies(${JSON.stringify(ids)}).then((r) => JSON.stringify(r)).catch(() => '{}')`);
  try { Object.assign(merc.especies, JSON.parse(bruto)); } catch {}
}

// ---------- sniper ----------
async function avaliarVitrine(obs, vitrine) {
  const s = sniperCfg();
  const nossos = new Set(online().map((q) => (q.jogo?.nick || '').toLowerCase()).filter(Boolean));
  const nossosIds = new Set(online().map((q) => q.jogo?.id).filter((x) => x != null));
  const novos = [];
  for (const tipo of Object.keys(vitrine)) {
    const ls = vitrine[tipo].linhas || [];
    if (tipo === 'pokemon' && ls.length >= 10 && ls.every((a) => a && !merc.vistos.has(a.id))) merc.paginaExtra.add('pokemon');
    for (const a of ls) {
      if (!a || merc.vistos.has(a.id)) continue;
      merc.vistos.add(a.id);
      merc.status.anuncios++;
      if ((a.vendedor && nossos.has(String(a.vendedor).toLowerCase())) || (a.vendedorId != null && nossosIds.has(a.vendedorId))) continue; // nunca compra de você mesmo
      if (a.moeda === 'orb' && !s.gemas) continue;
      novos.push(a);
    }
  }
  if (merc.vistos.size > 20000) merc.vistos = new Set([...merc.vistos].slice(-5000));
  if (!novos.length) return;
  // Pokémon novos: só o nome da espécie (pelo motor, na conta observadora) para o registro.
  const pokes = novos.filter((a) => a.tipo === 'pokemon' && a.ficha);
  if (pokes.length && s.pokemon) {
    for (const a of pokes) if (a.ficha.speciesId && !merc.especies[a.ficha.speciesId]) (merc.especiesPedir ||= new Set()).add(a.ficha.speciesId);
    if (merc.especiesPedir?.size) await buscarNomesEspecies(obs);
  }
  for (const a of novos) {
    const ok = a.tipo === 'pokemon' ? (s.pokemon ? avaliarPokemon(a) : null) : (s.itens ? avaliarItem(a) : null);
    if (ok) oportunidade(a, ok);
  }
}

function avaliarItem(a) {
  const s = sniperCfg();
  const id = idDoItem(a);
  const nome = nomeDoItem(id, a.ficha?.nome || a.nome || a.item?.nome);
  if (!id) return null;
  if (PEDRAS_COMUNS.has(nome)) return null;
  const nr = precoNormalItem(id, a.moeda);
  if (!nr) return null;
  const preco = Number(a.preco);
  if (!(preco > 0) || preco > limiteItem(nr.ref, s)) return null;
  return { nome, ref: nr.ref, refTxt: `preço normal (${nr.txt})`, pct: (preco / nr.ref) * 100 };
}

/**
 * O "preço normal" de um item agora: o MENOR entre a média de 7 dias do jogo e a mediana das vendas das
 * últimas 24 h (com 3+ vendas). Se o item está caindo de verdade, a mediana recente puxa o normal para
 * baixo e o sniper não confunde a queda do mercado com um anúncio errado. Precisa de 5+ unidades
 * vendidas em 7 dias (item sem mercado não tem "normal").
 */
function precoNormalItem(id, moeda) {
  const md = merc.medias?.[id]?.[moeda];
  if (!md || !(md.media > 0) || (md.unidades || 0) < sniperCfg().minVendasItem) return null;
  const desde = Date.now() - 24 * 3600e3;
  const xs = [];
  for (const v of merc.hist.values()) if (v.tipo === 'item' && v.it === id && v.m === moeda && v.em >= desde) xs.push(v.u);
  const med24 = xs.length >= 3 ? mediana(xs) : null;
  if (med24 && med24 < md.media) return { ref: med24, txt: `mediana de ${xs.length} vendas em 24 h` };
  return { ref: md.media, txt: `média 7 dias, ${num(md.unidades)} vendidos` };
}
const limiteItem = (ref, s) => ref * (1 - Math.min(99, Math.max(1, Number(s.descontoItem) || 0)) / 100);

/** Os itens mais vendidos com o preço normal e até quanto o sniper paga, para mostrar no painel. */
function exemplosItens(s, max = 6) {
  const out = [];
  for (const [idTxt, porMoeda] of Object.entries(merc.medias || {})) {
    const id = Number(idTxt);
    const nome = nomeDoItem(id);
    if (PEDRAS_COMUNS.has(nome)) continue;
    const nr = precoNormalItem(id, 'gold');
    if (nr) out.push({ nome, unid: porMoeda.gold.unidades || 0, ref: nr.ref, lim: limiteItem(nr.ref, s) });
  }
  return out.sort((a, b) => b.unid - a.unid).slice(0, max);
}

/** A mediana do preço de pokémon em moedas (sem shiny) nas vendas guardadas: o "piso" do mercado hoje. */
function medianaPokemonOuro() {
  const xs = [];
  for (const v of merc.hist.values()) if (v.tipo === 'pokemon' && v.m === 'gold' && !v.sh) xs.push(v.u);
  return xs.length >= 20 ? { n: xs.length, med: mediana(xs) } : null;
}

function avaliarPokemon(a) {
  const s = sniperCfg();
  const f = a.ficha;
  const preco = Number(a.preco);
  if (!(preco > 0)) return null;
  const nome = `${merc.especies[f.speciesId] || f.nome || '#' + f.speciesId}${f.shiny ? ' ✨' : ''} Nv ${num(f.level || 1)}`;
  // 1) qualquer pokémon em moedas até o seu teto: os mais fracos que se anunciam (nota 3,5+) vendem
  //    por ~23–25M, então abaixo disso qualquer um compensa.
  if (a.moeda !== 'orb' && s.maxPokemon > 0 && preco <= s.maxPokemon) {
    const g = medianaPokemonOuro();
    return g ? { nome, ref: g.med, refTxt: `mediana dos pokémon (${num(g.n)} vendas)`, pct: (preco / g.med) * 100 }
      : { nome, ref: s.maxPokemon, refTxt: 'seu teto para qualquer pokémon', pct: (preco / s.maxPokemon) * 100 };
  }
  // 2) muito abaixo do que a espécie costuma vender
  const r = medianaEspecie(Number(f.speciesId), !!f.shiny, a.moeda);
  if (r.n >= s.minVendasEspecie && preco <= r.med * s.pctMediana / 100) {
    return { nome, ref: r.med, refTxt: `mediana de ${r.n} vendas`, pct: (preco / r.med) * 100 };
  }
  return null;
}

function oportunidade(a, av) {
  const s = sniperCfg();
  const qtd = Math.max(1, Number(a.qtd) || 1);
  const total = Number(a.preco) * qtd;
  const teto = a.moeda === 'orb' ? s.maxGemas : s.maxOuro;
  const base = { id: a.id, item: av.nome, preco: Number(a.preco), qtd, moeda: a.moeda, ref: av.ref, refTxt: av.refTxt, pct: av.pct };
  registrar({ tipo: 'detectado', ...base, texto: `${av.nome}${qtd > 1 ? ` ×${qtd}` : ''} por ${precoTxt(Number(a.preco), a.moeda)} (${av.pct < 1 ? '<1' : num(av.pct, 0)}% da ${av.refTxt})` });
  toast(`Sniper: ${av.nome} por ${precoTxt(Number(a.preco), a.moeda)} — ${av.pct < 1 ? '<1' : num(av.pct, 0)}% da referência`);
  if (!s.comprar) return;
  if (total > teto) { registrar({ tipo: 'pulado', ...base, texto: `acima do seu limite por compra (${precoTxt(teto, a.moeda)})` }); return; }
  const compradoras = online().filter((q) => s.contas[q.idx] && q.ready && !q.state.tomada);
  if (!compradoras.length) { registrar({ tipo: 'pulado', ...base, texto: 'nenhuma conta escolhida está online' }); return; }
  // A trava acaba em compravelEm (relógio do servidor) e os pedidos dos 3 primeiros segundos depois dela
  // entram no sorteio. A compra é agendada DENTRO da página de cada conta (fonte.agendarCompra): 1º pedido
  // 0,12 s depois da trava (+0,25 s por conta), reforços em +0,7 s e +1,5 s se o jogo ainda não confirmou.
  const libera = Number(a.compravelEm || 0);
  const desvio = compradoras[0].jogo?.desvio || 0;
  const liberaLocal = libera + desvio;
  merc.pendentes.set(Number(a.id), { contas: compradoras.map((q) => q.idx), em: Date.now(), pediram: new Set(), falharam: new Set(), resultados: new Map(), ...base });
  const msg = { t: 'market.comprar', id: Number(a.id), qtd, preco: Number(a.preco), moeda: a.moeda, sorteioUi: 1 };
  compradoras.forEach((q, i) => {
    js(q, `(() => { const f = ${SYM_JS}; return !!(f && f.agendarCompra && f.agendarCompra(${JSON.stringify(msg)}, ${libera}, ${120 + i * 250})); })()`)
      .then((ok) => { if (!ok) registrar({ tipo: 'erro', conta: nomeConta(q), ...base, texto: 'não deu para agendar nesta conta (recarregando?)' }); });
  });
  registrar({ tipo: 'agendado', ...base, texto: `${compradoras.map(nomeConta).join(', ')} vão pedir ${liberaLocal > Date.now() ? `às ${hora(liberaLocal)} (fim da trava, janela do sorteio)` : 'agora (já liberado)'}` });
}

// Resultado: "marketComprado" (comprou), "mktSorteio" fase "fim" (ok = ganhou o sorteio; perdeu = outro levou),
// e erros do servidor logo depois de um pedido (preço mudou, sem saldo, conta pede código, KYC...).
const eventosVistos = new Set();
const RESULTADO_TXT = { perdeu: 'perdeu', recusado: 'o jogo recusou', semResposta: 'o jogo não respondeu', naoEnviou: 'não deu para enviar', sorteio: 'entrou no sorteio, sem resultado', cancelado: 'parou (outra conta já comprou)' };

function aoEventos(p, eventos) {
  for (const e of eventos) {
    const chave = p.idx + ':' + (e.seq ?? e.em + e.k);
    if (eventosVistos.has(chave)) continue; // duas leituras ao mesmo tempo não repetem o registro
    eventosVistos.add(chave);
    if (e.k !== 'launcherPedido' && e.k !== 'launcherResultado') continue; // o resultado vem resumido pela página
    const pend = merc.pendentes.get(Number(e.id));
    if (!pend || !pend.contas.includes(p.idx)) continue;
    if (e.k === 'launcherPedido') {
      (e.ok ? pend.pediram : pend.falharam).add(p.idx);
      if (!pend.timerPedido) pend.timerPedido = setTimeout(() => registrarPedido(pend), 2500);
      continue;
    }
    pend.resultados.set(p.idx, e);
    if (e.resultado === 'comprou' && !pend.ganhou) {
      pend.ganhou = p.idx;
      const lucro = pend.ref ? (pend.ref - pend.preco) * pend.qtd : null;
      registrar({ tipo: 'ganhou', conta: nomeConta(p), id: pend.id, item: pend.item, preco: pend.preco, qtd: pend.qtd, moeda: pend.moeda, ref: pend.ref,
        texto: `COMPROU por ${precoTxt(pend.preco * pend.qtd, pend.moeda)}${lucro > 0 ? ` (referência ${precoTxt(pend.ref * pend.qtd, pend.moeda)})` : ''}${pend.contas.length > 1 ? ' — as outras contas param aqui' : ''}` });
      toast(`Sniper: ${nomeConta(p)} comprou ${pend.item}!`);
      diag(`sniper: ${nomeConta(p)} comprou ${pend.item} por ${pend.preco} ${pend.moeda}`);
      alertarCompra(p, pend);
      for (const q of online()) if (q !== p && pend.contas.includes(q.idx)) js(q, `(() => { const f = ${SYM_JS}; return !!(f && f.cancelarCompra && f.cancelarCompra(${Number(pend.id)})); })()`);
    }
    if (pend.resultados.size >= pend.contas.length) fecharPendente(pend);
    else if (!pend.timerFim) pend.timerFim = setTimeout(() => fecharPendente(pend), 30e3);
  }
  for (const [id, x] of merc.pendentes) if (Date.now() - x.em > 10 * 60e3) merc.pendentes.delete(id);
  if (eventosVistos.size > 5000) eventosVistos.clear();
}

/** Uma linha só: quem pediu (e quem não conseguiu enviar). */
function registrarPedido(pend) {
  const nomes = (set) => [...set].map((i) => cfg.accounts[i].name).join(', ');
  const base = { id: pend.id, item: pend.item, preco: pend.preco, qtd: pend.qtd, moeda: pend.moeda, ref: pend.ref };
  registrar({ tipo: 'tentou', ...base, texto: `pedido enviado por ${pend.pediram.size} conta${pend.pediram.size === 1 ? '' : 's'}${pend.pediram.size ? `: ${nomes(pend.pediram)}` : ''}${pend.falharam.size && ![...pend.falharam].every((i) => pend.pediram.has(i)) ? ` · não enviou: ${nomes([...pend.falharam].filter((i) => !pend.pediram.has(i)))}` : ''}` });
}

/** Uma linha só de resultado quando ninguém comprou (quem comprou já tem a dele). */
function fecharPendente(pend) {
  if (pend.fechado) return;
  pend.fechado = true;
  clearTimeout(pend.timerFim);
  if (pend.ganhou != null) return;
  const rs = [...pend.resultados.values()];
  const base = { id: pend.id, item: pend.item, preco: pend.preco, qtd: pend.qtd, moeda: pend.moeda, ref: pend.ref };
  if (!rs.length) { registrar({ tipo: 'perdeu', ...base, texto: 'sem resultado das contas (recarregaram?)' }); return; }
  const porTipo = new Map();
  for (const r of rs) porTipo.set(r.resultado + '|' + (r.detalhe || ''), r);
  const partes = [...porTipo.values()].map((r) => `${RESULTADO_TXT[r.resultado] || r.resultado}${r.detalhe && r.resultado !== 'naoEnviou' ? `: ${r.detalhe}` : ''}`);
  registrar({ tipo: 'perdeu', ...base, texto: `ninguém comprou — ${partes.join(' · ')}` });
}

/** Comprou: "!" no card da conta (fica até você clicar) e a barra de tarefas pisca se o launcher não estiver na frente. */
function alertarCompra(p, pend) {
  const acc = cfg.accounts[p.idx];
  acc.sniperAlerta = { item: pend.item, total: pend.preco * pend.qtd, moeda: pend.moeda, em: Date.now() };
  save();
  renderPanel(p);
  try { window.launcher.atencao(); } catch {}
}

// ---------- pokébolas automáticas ----------
function autoBolas() {
  const b = bolaCfg();
  if (!b.ligado || !b.bolaId) return;
  const bola = merc.bolas.find((x) => x.id === Number(b.bolaId));
  if (!bola || !bola.compravel) return;
  for (const p of online()) {
    if (!b.contas[p.idx] || !p.jogo || !p.jogo.balls) continue;
    const tem = Number(p.jogo.balls[bola.id]) || 0;
    if (tem >= b.minimo) continue;
    if (Date.now() - (merc.bolaEm.get(p.idx) || 0) < 2 * 60e3) continue; // espera o estoque atualizar
    const custo = Number(bola.priceGold) * b.comprar;
    if (p.jogo.gold != null && p.jogo.gold < custo) {
      if (Date.now() - (merc.bolaEm.get(`sem${p.idx}`) || 0) > 30 * 60e3) {
        merc.bolaEm.set(`sem${p.idx}`, Date.now());
        registrar({ tipo: 'bola', conta: nomeConta(p), texto: `sem moedas para ${num(b.comprar)} ${bola.nome} (${fmt(custo)})` });
      }
      continue;
    }
    merc.bolaEm.set(p.idx, Date.now());
    js(p, `(() => { const f = ${SYM_JS}; return !!(f && f.enviar && f.enviar(${JSON.stringify({ t: 'shop.buy', kind: 'ball', id: bola.id, qty: Number(b.comprar) })})); })()`)
      .then((ok) => registrar({ tipo: 'bola', conta: nomeConta(p), texto: ok ? `tinha ${num(tem)} ${bola.nome} — comprou ${num(b.comprar)} (${fmt(custo)} moedas)` : 'não deu para enviar a compra agora' }));
  }
}

// ---------- relatório flutuante ----------
let flutuanteAberto = false;
function dadosRelatorio() {
  const ps = live();
  const contas = ps.map((p) => {
    const s = p.state || {};
    const ses = s.sessao || {};
    const horas = ses.ms ? ses.ms / 3.6e6 : 0;
    return {
      nome: nomeConta(p), on: !!s.loggedIn && !s.tomada && s.wsOpen !== false,
      estado: !s.loggedIn ? 'fora' : s.tomada ? 'aberta em outro lugar' : s.wsOpen === false ? 'reconectando' : '',
      xph: xpPerHour(p), sess: p.gained, ram: p.ramMb || 0, modo: s.ultra ? 'ULTRA' : s.eco ? 'sem cena' : '',
      shinyV: ses.shiniesVistos || 0, shinyC: ses.shinies || 0, ouroH: horas > 0.05 ? (ses.gold || 0) / horas : null,
      drops: { bossTokens: ses.bossTokens, fragChave: ses.fragChave, fragShiny: ses.fragShiny, fragBicicleta: ses.fragBicicleta, ossoSacrificio: ses.ossoSacrificio },
    };
  });
  const xph = ps.reduce((t, p) => t + (xpPerHour(p) || 0), 0);
  const s = sniperCfg();
  return {
    online: online().length, total: ps.length, xph, ram: ramTotalMb || 0, contas,
    extra: `${s.ligado ? `Sniper ${s.comprar ? 'comprando' : 'avisando'}` : 'Sniper desligado'} · ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`,
  };
}
async function alternarFlutuante() {
  flutuanteAberto = await window.launcher.flutuanteAlternar();
  $('#btn-flutuante').classList.toggle('on', flutuanteAberto);
  if (flutuanteAberto) setTimeout(() => window.launcher.flutuanteDados(dadosRelatorio()), 600);
}

// ---------- painel ----------
const painelAberto = () => $('#painel').classList.contains('aberto');
function abrirPainel(aba) {
  if (aba) painelAba = aba;
  const el = $('#painel');
  const abrir = aba ? true : !el.classList.contains('aberto');
  el.classList.toggle('aberto', abrir);
  $('#btn-mercado').classList.toggle('on', abrir);
  if (abrir) pintarPainel();
}

/** Repintura automática (ciclos): não atrapalha quem está digitando um número ou escolhendo uma opção. */
function repintarAuto() {
  const a = document.activeElement;
  if (a && $("#painel").contains(a) && (a.tagName === "SELECT" || a.type === "number")) return;
  pintarPainel();
}

function pintarPainel() {
  const el = $('#painel');
  const corpo = painelAba === 'sniper' ? abaSniper() : painelAba === 'bolas' ? abaBolas() : abaMercadoAgora();
  el.innerHTML = `
    <div class="sheet-head"><div><b>Mercado</b><small>${merc.status.observadora ? `observando com ${escH(merc.status.observadora)}${merc.status.cicloEm ? ' · ' + hora(merc.status.cicloEm) : ''}` : 'nenhuma conta online'}</small></div>
      <div class="sheet-acoes"><button class="ibtn p-atualizar" data-tip="Atualizar agora"><i class="ic">${svgIcon('reload')}</i></button><button class="ibtn p-fechar" data-tip="Fechar"><i class="ic">${svgIcon('x')}</i></button></div></div>
    <div class="sheet-tabs">
      <button data-aba="mercado" class="${painelAba === 'mercado' ? 'on' : ''}">Agora</button>
      <button data-aba="sniper" class="${painelAba === 'sniper' ? 'on' : ''}">Sniper${sniperCfg().ligado ? ' ●' : ''}</button>
      <button data-aba="bolas" class="${painelAba === 'bolas' ? 'on' : ''}">Pokébolas${bolaCfg().ligado ? ' ●' : ''}</button>
    </div>
    <div class="sheet-corpo"><div class="p-saude">${saude().map((x) => `<span class="${x.ok ? 'ok' : 'ruim'}"><i></i><b>${x.nome}</b> ${escH(x.txt)}</span>`).join('')}</div>${merc.status.aviso ? `<div class="sheet-dica">${escH(merc.status.aviso)}</div>` : ''}${corpo}</div>`;
  $('.p-fechar', el).onclick = () => abrirPainel();
  $('.p-atualizar', el).onclick = () => { merc.ultimoHistPedido = 0; merc.ultimaMediaPedida = 0; cicloMercado(); toast('Pedindo os números ao servidor…'); };
  $$('.sheet-tabs button', el).forEach((b) => (b.onclick = () => { painelAba = b.dataset.aba; pintarPainel(); }));
  $$('[data-grafico]', el).forEach((tr) => (tr.onclick = () => { graficoChave = graficoChave === tr.dataset.grafico ? null : tr.dataset.grafico; pintarPainel(); }));
  ligarFormulario(el);
}

// ---------- gráficos (SVG simples, uma série e um eixo cada; a dica aparece ao passar o mouse) ----------
const HORA = 3600e3;
/** Referência de cada grupo para o índice por hora: média de 7 dias (itens) ou mediana guardada (espécies, 8+). */
function referencias() {
  const porEsp = new Map();
  for (const v of merc.hist.values()) if (v.tipo === 'pokemon') { const k = `${v.sp}:${v.sh ? 1 : 0}:${v.m}`; (porEsp.get(k) || porEsp.set(k, []).get(k)).push(v.u); }
  const esp = new Map();
  for (const [k, xs] of porEsp) if (xs.length >= 8) esp.set(k, mediana(xs));
  return (v) => v.tipo === 'item' ? (merc.medias?.[v.it]?.[v.m]?.media || null) : (esp.get(`${v.sp}:${v.sh ? 1 : 0}:${v.m}`) || null);
}
/** As últimas 24 h, hora a hora: vendas e índice (preço contra a referência, pesado pelas vendas). */
function seriesHoras(horas = 24) {
  const fim = Math.ceil(Date.now() / HORA) * HORA, ini = fim - horas * HORA;
  const b = Array.from({ length: horas }, (_, i) => ({ t: ini + i * HORA, vendas: 0, grupos: new Map() }));
  const ref = referencias();
  for (const v of merc.hist.values()) {
    if (v.em < ini) continue;
    const x = b[Math.min(horas - 1, Math.floor((v.em - ini) / HORA))];
    x.vendas++;
    const r = ref(v);
    if (!r) continue;
    const k = v.tipo === 'item' ? `i${v.it}${v.m}` : `p${v.sp}${v.sh}${v.m}`;
    (x.grupos.get(k) || x.grupos.set(k, { r, us: [] }).get(k)).us.push(v.u);
  }
  return b.map((x) => {
    let peso = 0, soma = 0;
    for (const g of x.grupos.values()) { peso += g.us.length; soma += g.us.length * Math.log(mediana(g.us) / g.r); }
    return { t: x.t, vendas: x.vendas, indice: peso >= 3 ? (Math.exp(soma / peso) - 1) * 100 : null };
  });
}
/** Preço (mediana por hora) de uma linha da tabela nas 48 h guardadas. */
function seriePreco(l) {
  const fim = Math.ceil(Date.now() / HORA) * HORA, ini = fim - 48 * HORA;
  const b = Array.from({ length: 48 }, (_, i) => ({ t: ini + i * HORA, us: [] }));
  for (const v of merc.hist.values()) {
    if (v.em < ini || v.tipo !== l.tipo || v.m !== l.m) continue;
    if (l.tipo === 'item' ? v.it !== l.it : (v.sp !== l.sp || v.sh !== l.sh)) continue;
    b[Math.min(47, Math.floor((v.em - ini) / HORA))].us.push(v.u);
  }
  return b.map((x) => ({ t: x.t, v: x.us.length ? mediana(x.us) : null, n: x.us.length }));
}
const horaCurta = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const W = 320, PAD_E = 40, PAD_B = 14;
function eixoX(pts, h) {
  return `<text x="${PAD_E}" y="${h - 2}" class="g-ax">${horaCurta(pts[0].t)}</text><text x="${W}" y="${h - 2}" class="g-ax" text-anchor="end">agora</text>`;
}
function graficoBarras(pts, h = 74) {
  const max = Math.max(1, ...pts.map((p) => p.vendas)), bw = (W - PAD_E) / pts.length, alt = h - PAD_B - 6;
  const barras = pts.map((p, i) => {
    const y = h - PAD_B - (p.vendas / max) * alt, x = PAD_E + i * bw;
    const dica = `<title>${horaCurta(p.t)}–${horaCurta(p.t + HORA)}: ${num(p.vendas)} vendas</title>`;
    return `<g><rect x="${x}" y="6" width="${bw}" height="${alt}" fill="transparent">${dica}</rect>${p.vendas ? `<rect class="g-barra" x="${x + 1}" y="${y}" width="${Math.max(1, bw - 2)}" height="${h - PAD_B - y}" rx="1.5">${dica}</rect>` : ''}</g>`;
  }).join('');
  return `<svg class="g" viewBox="0 0 ${W} ${h}" preserveAspectRatio="none"><line class="g-base" x1="${PAD_E}" x2="${W}" y1="${h - PAD_B}" y2="${h - PAD_B}"/><text x="${PAD_E - 4}" y="12" class="g-ax" text-anchor="end">${num(max)}</text><text x="${PAD_E - 4}" y="${h - PAD_B}" class="g-ax" text-anchor="end">0</text>${barras}${eixoX(pts, h)}</svg>`;
}
/** Linha com pontos; ref = linha tracejada de referência (zero do índice ou preço de referência). */
function graficoLinha(pts, { ref = null, rotulo = (v) => num(v), h = 84 } = {}) {
  const vs = pts.map((p) => p.v).filter((v) => v != null);
  if (vs.length < 2) return '<div class="g-vazio">poucos dados ainda para o gráfico (precisa de vendas em 2 horas diferentes)</div>';
  let lo = Math.min(...vs, ref ?? Infinity), hi = Math.max(...vs, ref ?? -Infinity);
  if (hi === lo) { hi += Math.abs(hi) * 0.1 || 1; lo -= Math.abs(lo) * 0.1 || 1; }
  const alt = h - PAD_B - 8, bw = (W - PAD_E) / pts.length;
  const X = (i) => PAD_E + (i + 0.5) * bw, Y = (v) => 6 + (1 - (v - lo) / (hi - lo)) * alt;
  let d = '', antes = false;
  pts.forEach((p, i) => { if (p.v == null) { antes = false; return; } d += `${antes ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p.v).toFixed(1)}`; antes = true; });
  const pontos = pts.map((p, i) => p.v == null ? '' : `<g><rect x="${PAD_E + i * bw}" y="0" width="${bw}" height="${h - PAD_B}" fill="transparent"><title>${horaCurta(p.t)}: ${p.dica || rotulo(p.v)}</title></rect><circle class="g-ponto" cx="${X(i)}" cy="${Y(p.v)}" r="2.2"/></g>`).join('');
  const linhaRef = ref == null ? '' : `<line class="g-ref" x1="${PAD_E}" x2="${W}" y1="${Y(ref)}" y2="${Y(ref)}"/>`;
  return `<svg class="g" viewBox="0 0 ${W} ${h}" preserveAspectRatio="none"><text x="${PAD_E - 4}" y="12" class="g-ax" text-anchor="end">${rotulo(hi)}</text><text x="${PAD_E - 4}" y="${h - PAD_B}" class="g-ax" text-anchor="end">${rotulo(lo)}</text>${linhaRef}<path class="g-linha" d="${d}"/>${pontos}${eixoX(pts, h)}</svg>`;
}

function abaMercadoAgora() {
  const r = resumoMercado();
  const acompanhar = cfg.mercadoAcompanhar !== false;
  const chave = `<label class="p-linha"><input type="checkbox" data-cfg="mercadoAcompanhar" ${acompanhar ? 'checked' : ''}> Acompanhar o mercado (1 consulta por minuto, numa conta)</label>`;
  if (!r.total) return `${chave}<div class="sheet-vazio"><b>Juntando as vendas…</b><p>O launcher lê o histórico global de vendas do jogo a cada minuto. Em alguns minutos aparecem os números da última hora.</p></div>`;
  const ind = r.indice;
  const sentido = ind == null ? 'sem dados suficientes' : ind > 5 ? 'em ALTA' : ind < -5 ? 'em BAIXA' : 'estável';
  const cor = ind == null ? '' : ind > 5 ? 'ok' : ind < -5 ? 'ruim' : '';
  const linhas = r.linhas.slice(0, 25).map((l) => `<tr class="g-linha-tab ${graficoChave === l.chave ? 'aberta' : ''}" data-grafico="${escH(l.chave)}">
      <td>${escH(l.nome)}<small>${l.tipo === 'pokemon' ? 'pokémon' : 'item'} · ${moedaTxt(l.m)}</small></td>
      <td class="n">${num(l.vendas)}${l.unid !== l.vendas ? `<small>${num(l.unid)} un.</small>` : ''}</td>
      <td class="n">${l.m === 'orb' ? gem(l.med1h) : fmt(l.med1h)}</td>
      <td class="n">${l.ref ? (l.m === 'orb' ? gem(l.ref) : fmt(l.ref)) : '—'}<small>${escH(l.refTxt)}</small></td>
      <td class="n">${l.varPct == null ? '—' : `<em class="tag ${l.varPct > 5 ? 'ok' : l.varPct < -5 ? 'ruim' : ''}">${l.varPct > 0 ? '+' : ''}${num(l.varPct, 0)}%</em>`}</td></tr>${graficoChave === l.chave ? `<tr class="g-aberto"><td colspan="5"><div class="g-tit">${escH(l.nome)} · preço por hora (mediana), 48 h${l.ref ? ' · tracejado = referência' : ''}</div>${graficoLinha(seriePreco(l).map((p) => ({ ...p, dica: p.v == null ? '' : `${l.m === 'orb' ? gem(p.v) : fmt(p.v)} (${num(p.n)} vendas)` })), { ref: l.ref, rotulo: (v) => (l.m === 'orb' ? gem(v) : fmt(v)) })}</td></tr>` : ''}`).join('');
  const sh = seriesHoras();
  return `${chave}
    <div class="sheet-ctx"><span>Vendas na última hora <b>${num(r.vendas)}</b></span><span>Moedas <b>${fmt(r.ouro)}</b></span><span>Gemas <b>${num(r.gemas)}</b></span></div>
    <div class="sheet-atual">Mercado <b>${sentido}</b>${ind == null ? '' : ` <em class="tag ${cor}">${ind > 0 ? '+' : ''}${num(ind, 1)}%</em>`} — preço da última hora contra a referência de cada coisa (média de 7 dias dos itens; mediana guardada das espécies), pesado pelo número de vendas.</div>
    <div class="g-tit">Vendas por hora · 24 h</div>${graficoBarras(sh)}
    <div class="g-tit">Índice do mercado por hora · 24 h <small>(0% = preço de referência; acima = mais caro)</small></div>${graficoLinha(sh.map((p) => ({ t: p.t, v: p.indice })), { ref: 0, rotulo: (v) => `${v > 0 ? '+' : ''}${num(v, 0)}%` })}
    <div class="g-tit">Última hora <small>(clique numa linha para ver o preço dela em 48 h)</small></div>
    <table class="renda"><thead><tr><th>Coisa</th><th class="n">Vendas 1h</th><th class="n">Mediana 1h</th><th class="n">Referência</th><th class="n">Variação</th></tr></thead><tbody>${linhas}</tbody></table>
    <p class="sheet-nota">Vendas guardadas: ${num(r.total)} desde ${r.desde ? quando(r.desde) : '—'} (o launcher acompanha enquanto está aberto e guarda 48 h). Transferências (preço 1 ou 2) ficam de fora.</p>`;
}

function chkContas(nome, lista) {
  return live().map((p) => `<label class="p-conta"><input type="checkbox" data-contas="${nome}" data-idx="${p.idx}" ${lista[p.idx] ? 'checked' : ''}> ${escH(nomeConta(p))}</label>`).join('');
}

const ROTULO_LOG = { detectado: 'achou', agendado: 'agendou', tentou: 'pediu', sorteio: 'sorteio', ganhou: 'COMPROU', perdeu: 'perdeu', erro: 'erro', pulado: 'pulou', bola: 'pokébola' };
function linhasLog(filtro) {
  const ls = merc.log.filter(filtro).slice(-60).reverse();
  if (!ls.length) return '<p class="sheet-nota">Nada registrado ainda.</p>';
  return `<div class="p-log">${ls.map((e) => `<div class="p-log-l ${e.tipo}"><span>${hora(e.em)}</span><b>${ROTULO_LOG[e.tipo] || e.tipo}</b>${e.conta ? `<i>${escH(e.conta)}</i>` : ''}<span class="t">${e.item ? `<b>${escH(e.item)}</b> · ` : ''}${escH(e.texto || '')}</span></div>`).join('')}</div>`;
}

function abaSniper() {
  const s = sniperCfg();
  const n = (k, v, step = 1) => `<input type="number" min="0" step="${step}" data-sniper="${k}" value="${v}">`;
  const ganhos = merc.log.filter((e) => e.tipo === 'ganhou');
  return `
    <label class="p-linha forte"><input type="checkbox" data-sniper="ligado" ${s.ligado ? 'checked' : ''}> Sniper ligado</label>
    <div class="p-grupo">
      <label class="p-linha"><input type="radio" name="sn-modo" data-sniper-modo="avisar" ${!s.comprar ? 'checked' : ''}> Só avisar (você compra na mão)</label>
      <label class="p-linha"><input type="radio" name="sn-modo" data-sniper-modo="comprar" ${s.comprar ? 'checked' : ''}> Avisar e comprar sozinho</label>
      <div class="p-sub">Contas que tentam comprar:</div><div class="p-contas">${chkContas('sniper', s.contas)}</div>
    </div>
    <div class="p-grupo">
      <label class="p-linha"><input type="checkbox" data-sniper="pokemon" ${s.pokemon ? 'checked' : ''}> Pokémon</label>
      <div class="p-regra">qualquer pokémon por até ${n('maxPokemon', s.maxPokemon, 500000)} moedas <small>(${(() => { const g = medianaPokemonOuro(); return g ? `hoje a mediana das vendas de pokémon é ${fmt(g.med)}` : 'os mais fracos vendem por ~23–25M'; })()})</small></div>
      <div class="p-regra">ou até ${n('pctMediana', s.pctMediana)}% da mediana da própria espécie, com ${n('minVendasEspecie', s.minVendasEspecie)}+ vendas vistas <small>(pega os caros com um zero a menos)</small></div>
      <label class="p-linha"><input type="checkbox" data-sniper="itens" ${s.itens ? 'checked' : ''}> Itens do RMT <small>(pedras de evolução ficam fora)</small></label>
      <div class="p-regra">comprar quando estiver ${n('descontoItem', s.descontoItem)}% mais barato que o preço normal</div>
      ${(() => {
        const ex = exemplosItens(s);
        if (!ex.length) return '<div class="p-regra"><small>(os preços aparecem aqui depois do primeiro ciclo, com uma conta online)</small></div>';
        return `<table class="renda p-ex"><thead><tr><th>Item</th><th class="n">Normal</th><th class="n">Compra até</th></tr></thead><tbody>${ex.map((x) => `<tr><td>${escH(x.nome)}</td><td class="n">${fmt(x.ref)}</td><td class="n"><b>${fmt(Math.min(x.lim, s.maxOuro || Infinity))}</b>${x.lim > s.maxOuro ? "<small>seu limite por compra</small>" : ""}</td></tr>`).join('')}</tbody></table>`;
      })()}
      <div class="p-regra"><small>"Normal" = o menor entre a média de 7 dias e as vendas das últimas 24 h. Se o item inteiro está caindo, o normal cai junto: só compra anúncio fora da curva.</small></div>
    </div>
    <div class="p-grupo">
      <div class="p-regra">no máximo ${n('maxOuro', s.maxOuro, 1000000)} moedas por compra <small>(o anúncio inteiro: preço × quantidade)</small></div>
      <label class="p-linha"><input type="checkbox" data-sniper="gemas" ${s.gemas ? 'checked' : ''}> Aceitar anúncios em Gemas, até ${n('maxGemas', s.maxGemas)} Gemas por compra</label>
      <div class="p-regra">olhar o mercado a cada ${n('intervaloS', s.intervaloS)} s <small>(mínimo ${SNIPER_MIN_S}; todo anúncio fica 2 min travado depois de criado ou de mudar o preço, então nenhum escapa)</small></div>
    </div>
    <p class="sheet-nota">Achou um anúncio que passa nas regras? Todas as contas marcadas pedem a compra assim que a trava de 2 min do jogo acaba, e o sorteio do jogo decide quem leva. Anúncios vistos: ${num(merc.status.anuncios)} · compras feitas: ${num(ganhos.length)}.</p>
    <div class="sheet-sub">Registro</div>
    ${linhasLog((e) => e.tipo !== 'bola')}
    <button class="p-limpar" data-limpar="sniper">Limpar o registro</button>`;
}

function abaBolas() {
  const b = bolaCfg();
  const compraveis = merc.bolas.filter((x) => x.compravel && x.priceGold > 0).sort((x, y) => x.priceGold - y.priceGold);
  const opcoes = compraveis.map((x) => `<option value="${x.id}" ${Number(b.bolaId) === x.id ? 'selected' : ''}>${escH(x.nome)} — ${fmt(x.priceGold)} moedas</option>`).join('');
  const estoque = live().map((p) => `<span>${escH(nomeConta(p))}: <b>${p.jogo?.balls && b.bolaId ? num(Number(p.jogo.balls[b.bolaId]) || 0) : '—'}</b></span>`).join('');
  return `
    <label class="p-linha forte"><input type="checkbox" data-bola="ligado" ${b.ligado ? 'checked' : ''}> Comprar pokébolas sozinho</label>
    <div class="p-grupo">
      <div class="p-regra">Bola: <select data-bola="bolaId"><option value="">— escolha —</option>${opcoes}</select>${compraveis.length ? '' : ' <small>(entre em uma conta para carregar a lista)</small>'}</div>
      <div class="p-regra">quando tiver menos de <input type="number" min="0" step="50" data-bola="minimo" value="${b.minimo}">, comprar <input type="number" min="1" step="50" data-bola="comprar" value="${b.comprar}"></div>
      <div class="p-sub">Contas:</div><div class="p-contas">${chkContas('bola', b.contas)}</div>
      <div class="sheet-ctx">${estoque}</div>
    </div>
    <p class="sheet-nota">Compra pelo Market do próprio jogo (moedas), conferindo o estoque a cada ciclo. Depois de comprar, espera 2 min antes de conferir de novo. Sem moedas suficientes, só avisa.</p>
    <div class="sheet-sub">Registro</div>
    ${linhasLog((e) => e.tipo === 'bola')}`;
}

function ligarFormulario(el) {
  const s = sniperCfg(), b = bolaCfg();
  const salvar = () => { save(); reprogramarCiclo(); };
  $$('[data-cfg]', el).forEach((i) => (i.onchange = () => { cfg[i.dataset.cfg] = i.checked; salvar(); }));
  $$('[data-sniper]', el).forEach((i) => (i.onchange = () => {
    const k = i.dataset.sniper;
    s[k] = i.type === 'checkbox' ? i.checked : Math.max(0, Number(i.value) || 0);
    if (k === 'intervaloS') s[k] = Math.max(SNIPER_MIN_S, s[k]);
    if (k === 'ligado' && s.ligado) { merc.vistos.clear(); merc.status.anuncios = 0; diag(`sniper ligado (${s.comprar ? 'comprando' : 'só avisando'})`); }
    salvar(); pintarPainel();
  }));
  $$('[data-sniper-modo]', el).forEach((i) => (i.onchange = () => { s.comprar = i.dataset.sniperModo === 'comprar'; salvar(); pintarPainel(); }));
  $$('[data-bola]', el).forEach((i) => (i.onchange = () => {
    const k = i.dataset.bola;
    b[k] = i.type === 'checkbox' ? i.checked : k === 'bolaId' ? (i.value ? Number(i.value) : null) : Math.max(0, Number(i.value) || 0);
    salvar(); pintarPainel();
  }));
  $$('[data-contas]', el).forEach((i) => (i.onchange = () => { (i.dataset.contas === 'sniper' ? s : b).contas[Number(i.dataset.idx)] = i.checked; salvar(); }));
  $$('[data-limpar]', el).forEach((bt) => (bt.onclick = () => { merc.log = merc.log.filter((e) => e.tipo === 'bola'); window.launcher.dadosSalvar('sniper', { log: merc.log }); pintarPainel(); }));
}

// ---------- início ----------
let timerCiclo = null, timerSniper = null, ramTotalMb = 0, sniperRodando = 0, mercadoRodando = 0;

/** Saúde do radar e do sniper: ok, ou há quanto tempo pararam e por quê. */
function saude() {
  const s = sniperCfg(), agora = Date.now();
  const desde = (t) => { const x = Math.round((agora - t) / 1000); return x < 90 ? `${x} s` : `${Math.round(x / 60)} min`; };
  const semConta = !escolherObservadora() ? motivoSemObservadora() : '';
  const out = [];
  if (cfg.mercadoAcompanhar !== false || s.ligado) {
    const t = merc.status.radarEm || 0, ok = t && agora - t < 3 * 60e3;
    out.push({ nome: 'Radar', ok, txt: ok ? `lendo as vendas · última leitura há ${desde(t)}` : semConta ? `parado: ${semConta}` : t ? `sem leitura há ${desde(t)}` : 'começando…' });
  }
  if (s.ligado) {
    const t = merc.status.cicloEm || 0, ok = t && agora - t < Math.max(30e3, 4 * s.intervaloS * 1000);
    out.push({ nome: 'Sniper', ok, txt: ok ? `buscando a cada ${Math.max(SNIPER_MIN_S, s.intervaloS)} s · última busca há ${desde(t)}` : semConta ? `parado: ${semConta}` : t ? `sem busca há ${desde(t)}` : 'começando…' });
  }
  return out;
}
let avisouParado = 0;
function vigiar() {
  const parado = saude().filter((x) => !x.ok && !/começando/.test(x.txt));
  if (parado.length && Date.now() - avisouParado > 10 * 60e3) {
    avisouParado = Date.now();
    diag(`mercado: ${parado.map((x) => x.nome + ' ' + x.txt).join(' | ')}`);
    toast(`${parado.map((x) => x.nome).join(' e ')} ${parado.length > 1 ? 'parados' : 'parado'}: ${parado[0].txt.replace(/^parado: /, '')}`);
  }
  if (painelAberto()) repintarAuto();
}
function reprogramarCiclo() {
  clearInterval(timerCiclo);
  clearInterval(timerSniper);
  const s = sniperCfg();
  if (s.ligado || cfg.mercadoAcompanhar !== false || bolaCfg().ligado) {
    timerCiclo = setInterval(() => {
      if (mercadoRodando && Date.now() - mercadoRodando < 45e3) return;
      if (mercadoRodando) diag('ciclo do mercado preso há 45 s: liberado');
      mercadoRodando = Date.now();
      cicloMercado().catch((e) => diag(`ciclo do mercado: ${e && e.message}`)).finally(() => { mercadoRodando = 0; });
      vigiar();
    }, 30e3);
  }
  if (s.ligado) {
    timerSniper = setInterval(() => {
      if (sniperRodando && Date.now() - sniperRodando < 45e3) return; // uma volta por vez
      if (sniperRodando) diag('volta do sniper presa há 45 s: liberada');
      sniperRodando = Date.now();
      cicloSniper().catch((e) => diag(`sniper: ${e && e.message}`)).finally(() => { sniperRodando = 0; });
    }, Math.max(SNIPER_MIN_S, s.intervaloS) * 1000);
  }
}

async function iniciarMercado() {
  try {
    const m = await window.launcher.dadosLer('mercado');
    if (m && Array.isArray(m.hist)) { for (const [k, v] of m.hist) merc.hist.set(k, v); Object.assign(merc.especies, m.especies || {}); }
    const sn = await window.launcher.dadosLer('sniper');
    if (sn && Array.isArray(sn.log)) merc.log = sn.log.slice(-LOG_MAX);
  } catch {}
  $('#btn-mercado').onclick = () => abrirPainel();
  $('#btn-flutuante').onclick = alternarFlutuante;
  window.launcher.onFlutuante((m) => { flutuanteAberto = !!m.aberto; $('#btn-flutuante').classList.toggle('on', flutuanteAberto); });
  setInterval(() => { if (flutuanteAberto) window.launcher.flutuanteDados(dadosRelatorio()); }, 5000);
  reprogramarCiclo();
  setTimeout(() => cicloMercado().catch(() => {}), 20000);
}
