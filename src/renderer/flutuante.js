/**
 * Relatório flutuante: mostra o que a interface do launcher manda a cada poucos segundos.
 * Não fala com o jogo e não guarda nada.
 */
const $ = (s) => document.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => (n == null || !Number.isFinite(n) ? '—' : n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n)));
const mb = (v) => (!v ? '—' : v >= 1024 ? (v / 1024).toFixed(2) + ' GB' : Math.round(v) + ' MB');
const DROPS = [['bossTokens', 'Boss'], ['fragChave', 'Chave'], ['fragShiny', 'Shiny St.'], ['fragBicicleta', 'Bici'], ['ossoSacrificio', 'Osso']];

function pintar(d) {
  $('.ponto').className = 'ponto ' + (d.online === d.total && d.total ? 'on' : d.online ? 'alerta' : '');
  $('#resumo').textContent = `${d.online}/${d.total} online · ${fmt(d.xph)} XP/h · ${mb(d.ram)}`;
  const html = (d.contas || []).map((c) => {
    const drops = DROPS.filter(([k]) => c.drops && c.drops[k]).map(([k, r]) => `${r} <b>${c.drops[k]}</b>`).join(' · ');
    return `<div class="conta">
      <div class="l1"><span class="ponto ${c.on ? 'on' : c.estado ? 'alerta' : ''}"></span><span class="nome">${esc(c.nome)}</span>${c.modo ? `<span class="tag">${esc(c.modo)}</span>` : ''}<span class="num"><b>${fmt(c.xph)}</b> XP/h</span></div>
      <div class="l2">${c.estado ? `<span>${esc(c.estado)}</span>` : ''}<span>sessão <b>${c.sess ? '+' + fmt(c.sess) : '—'}</b></span><span>RAM <b>${mb(c.ram)}</b></span>${c.ouroH ? `<span>ouro/h <b>${fmt(c.ouroH)}</b></span>` : ''}</div>
      <div class="l3"><span class="shiny">✨ vistos <b>${c.shinyV ?? 0}</b> · capturados <b>${c.shinyC ?? 0}</b></span>${drops ? `<span>${drops}</span>` : ''}</div>
    </div>`;
  }).join('');
  $('#contas').innerHTML = html || '<p class="vazio">Nenhuma conta aberta.</p>';
  $('#rodape').textContent = d.extra || '';
}

window.flutuante.onDados(pintar);
window.flutuante.onModo((mini) => document.body.classList.toggle('mini', !!mini));
$('#b-mini').onclick = () => window.flutuante.acao('mini');
$('#b-launcher').onclick = () => window.flutuante.acao('launcher');
$('#b-fechar').onclick = () => window.flutuante.acao('fechar');
