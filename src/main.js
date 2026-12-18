/**
 * Launcher Alt: PokeIdle — processo principal (Electron).
 *
 * Responsável por: criar a janela, isolar cada conta em uma sessão própria,
 * aplicar as regras de segurança dos <webview> e medir o uso de memória.
 * O launcher não tem servidor nem telemetria: a única página aberta é o jogo. O "Onde caçar?" é um
 * motor próprio (src/game/hunt-engine.js) que roda dentro da conta, só quando você pede.
 */
const { app, BrowserWindow, ipcMain, shell, session, webContents, powerMonitor, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');

const GAME_PRELOAD = path.join(__dirname, 'preload', 'game-preload.js');
const PARTITIONS = [1, 2, 3, 4].map((n) => `persist:conta${n}`); // uma sessão isolada por conta

// --- Economia de memória/CPU ---------------------------------------------
// Modo "low-end" do Chromium: caches e buffers menores por processo.
app.commandLine.appendSwitch('enable-low-end-device-mode');
// Limita o heap do V8 por renderer. Era 1 GB; o jogo cresceu (v1.5xx) e contas chegavam ao teto e
// fechavam sozinhas ("o jogo travou"). 2 GB dá folga sem deixar uma conta crescer sem fim.
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=2048');
// Sem recursos que o launcher não usa (BackForwardCache guardaria páginas antigas na memória).
app.commandLine.appendSwitch('disable-features', [
  'CalculateNativeWinOcclusion', 'TranslateUI', 'MediaRouter', 'OptimizationHints', 'AutofillServerCommunication', 'BackForwardCache',
  // Proteção extra para página escondida: sem o "intensive wake-up throttling" (timers em 1 por minuto
  // depois de 5 min) e sem o "modo eficiência" do Windows. O ping do jogo sai a cada 25 s e o servidor
  // derruba quem fica ~60 s calado — os timers das contas não podem atrasar.
  'IntensiveWakeUpThrottling', 'QuickIntensiveWakeUpThrottlingAfterLoading', 'UseEcoQoSForBackgroundProcess',
].join(','));
app.commandLine.appendSwitch('disable-smooth-scrolling');
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
// O farm NÃO pode pausar quando a janela fica minimizada/coberta: mantém os timers do jogo a 100%.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

// Uma única instância.
if (!app.requestSingleInstanceLock()) app.quit();

// --- Configuração local ----------------------------------------------------
// Fica em %APPDATA%\launcher-alt-pokeidle\launcher-config.json (nomes, zoom, preferências).
const cfgFile = () => path.join(app.getPath('userData'), 'launcher-config.json');
const loadCfg = () => { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch { return null; } };

const isGameUrl = (u) => {
  try {
    const { protocol, hostname } = new URL(u);
    return protocol === 'https:' && (hostname === 'pokeidle.io' || hostname.endsWith('.pokeidle.io'));
  } catch { return false; }
};

ipcMain.handle('cfg:load', () => loadCfg());
ipcMain.handle('cfg:save', (_e, data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  fs.writeFileSync(cfgFile(), JSON.stringify(data, null, 2));
  return true;
});
// Só links https abrem no navegador padrão (ex.: o guia).
ipcMain.handle('open:external', (_e, url) => { if (/^https:\/\//.test(String(url))) shell.openExternal(url); });

// Preferências do jogo para a conta que está carregando (lidas pelo game-preload, de forma síncrona).
//  - force: mantidas o tempo todo (o "Sempre ..." dos Ajustes).
//  - once:  aplicadas só ao abrir a conta; depois quem manda é o jogo (não brigar com os botões dele).
// A cena (Modo Economia) não entra aqui: o jogo guarda sozinho e o launcher usa os botões do próprio jogo.
ipcMain.on('game:prefs', (e) => {
  const cfg = loadCfg() || {};
  const idx = PARTITIONS.findIndex((p) => session.fromPartition(p) === e.sender.session);
  const acc = (cfg.accounts || [])[idx] || {};
  const force = {};
  const once = {};
  if (cfg.forceOtim !== false) force['cfg-otimizado'] = '1';
  if (cfg.forceNight !== false) force['cfg-night'] = '1';
  // Conta no mudo = som do jogo desligado (o jogo nem toca/decodifica os sons).
  if (typeof acc.muted === 'boolean') once['cfg-som'] = acc.muted ? '0' : '1';
  e.returnValue = {
    force,
    once,
    keepLogin: cfg.keepLogin !== false,
    fps30: cfg.fps30 !== false,
    declineCookies: cfg.blockTrackers !== false, // com rastreadores bloqueados, a faixa de cookies é respondida com "Recusar"
  };
});

// --- Diagnóstico ----------------------------------------------------------
// Cada recarga, queda ou aviso importante vira uma linha em %APPDATA%\launcher-alt-pokeidle\diagnostico.log
// (com o motivo e a memória do momento). Só no seu PC; serve para descobrir por que uma conta fechou.
const diagFile = () => path.join(app.getPath('userData'), 'diagnostico.log');
function diag(linha) {
  try {
    const f = diagFile();
    try { if (fs.statSync(f).size > 1024 * 1024) fs.renameSync(f, f + '.old'); } catch {}
    fs.appendFileSync(f, `${new Date().toISOString()}  ${String(linha).slice(0, 500).replace(/[\r\n]+/g, ' ')}\n`);
  } catch {}
}
ipcMain.handle('diag:log', (_e, linha) => diag(linha));
ipcMain.handle('diag:abrir', () => { diag('diagnóstico aberto pelo usuário'); shell.showItemInFolder(diagFile()); });

// --- Dados do mercado e do sniper (arquivos próprios, fora da configuração) -----
const DADOS = new Set(['mercado', 'sniper']);
const dadosFile = (nome) => path.join(app.getPath('userData'), `${nome}.json`);
// Algo pede atenção (o sniper comprou): a barra de tarefas pisca até você voltar ao launcher.
ipcMain.on('janela:atencao', () => {
  if (!mainWin || mainWin.isDestroyed() || mainWin.isFocused()) return;
  mainWin.flashFrame(true);
  mainWin.once('focus', () => { if (!mainWin.isDestroyed()) mainWin.flashFrame(false); });
});
ipcMain.handle('dados:ler', (_e, nome) => {
  if (!DADOS.has(nome)) return null;
  try { return JSON.parse(fs.readFileSync(dadosFile(nome), 'utf8')); } catch { return null; }
});
ipcMain.handle('dados:salvar', (_e, nome, dados) => {
  if (!DADOS.has(nome) || !dados || typeof dados !== 'object') return false;
  fs.writeFileSync(dadosFile(nome), JSON.stringify(dados));
  return true;
});

// --- Relatório flutuante -----------------------------------------------------
// Uma janelinha por cima de tudo com o resumo das contas. Recebe os números da interface (nunca
// fala com o jogo) e lembra a posição e o tamanho em flutuante.json.
let mainWin = null;
let flutuante = null;
let flutuanteMini = false;
const flutFile = () => path.join(app.getPath('userData'), 'flutuante.json');
const TAM_NORMAL = { w: 320, h: 300 };
function abrirFlutuante() {
  if (flutuante && !flutuante.isDestroyed()) { flutuante.close(); return false; }
  let pos = {};
  try { pos = JSON.parse(fs.readFileSync(flutFile(), 'utf8')); } catch {}
  flutuanteMini = !!pos.mini;
  flutuante = new BrowserWindow({
    width: flutuanteMini ? TAM_NORMAL.w : pos.w || TAM_NORMAL.w, height: flutuanteMini ? 40 : pos.h || TAM_NORMAL.h, x: pos.x, y: pos.y,
    frame: false, resizable: true, alwaysOnTop: true, skipTaskbar: true, minimizable: false, maximizable: false, fullscreenable: false,
    minWidth: 220, minHeight: 40, backgroundColor: '#161618', title: 'Relatório', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload', 'float-preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
  });
  flutuante.setAlwaysOnTop(true, 'floating');
  flutuante.loadFile(path.join(__dirname, 'renderer', 'flutuante.html'));
  flutuante.once('ready-to-show', () => { flutuante.showInactive(); flutuante.webContents.send('modo', flutuanteMini); });
  const guardar = () => {
    if (!flutuante || flutuante.isDestroyed()) return;
    const b = flutuante.getBounds();
    const salvo = { x: b.x, y: b.y, mini: flutuanteMini, w: flutuanteMini ? pos.w || TAM_NORMAL.w : b.width, h: flutuanteMini ? pos.h || TAM_NORMAL.h : b.height };
    pos = salvo;
    try { fs.writeFileSync(flutFile(), JSON.stringify(salvo)); } catch {}
  };
  flutuante.on('moved', guardar);
  flutuante.on('resized', guardar);
  flutuante.on('close', guardar);
  flutuante.on('closed', () => { flutuante = null; if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('flutuante', { aberto: false }); });
  flutuante.alternarMini = () => {
    flutuanteMini = !flutuanteMini;
    const b = flutuante.getBounds();
    flutuante.setBounds({ x: b.x, y: b.y, width: flutuanteMini ? b.width : pos.w || TAM_NORMAL.w, height: flutuanteMini ? 40 : pos.h || TAM_NORMAL.h });
    flutuante.webContents.send('modo', flutuanteMini);
    guardar();
  };
  return true;
}
ipcMain.handle('flutuante:alternar', () => abrirFlutuante());
ipcMain.on('flutuante:dados', (_e, dados) => { if (flutuante && !flutuante.isDestroyed()) flutuante.webContents.send('dados', dados); });
ipcMain.on('flutuante:acao', (e, acao) => {
  if (!flutuante || e.sender !== flutuante.webContents) return;
  if (acao === 'fechar') flutuante.close();
  else if (acao === 'mini') flutuante.alternarMini();
  else if (acao === 'launcher' && mainWin && !mainWin.isDestroyed()) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.show(); mainWin.focus(); }
});

// O motor do "Onde caçar?": a interface injeta este código na conta quando você pede um cálculo.
let engineSource = null;
ipcMain.handle('engine:source', () => (engineSource ??= fs.readFileSync(path.join(__dirname, 'game', 'hunt-engine.js'), 'utf8')));

// --- Energia: o farm não pode parar com o PC ausente ------------------------
// O farm roda no servidor enquanto a conexão de cada conta estiver de pé. Se o Windows suspender o
// PC por inatividade, todas caem. "Manter o PC acordado" impede só a suspensão automática — a tela
// ainda apaga normalmente. Hibernar/suspender de propósito continua possível (aí nada roda), e na
// volta o launcher reconecta tudo (evento 'resume' abaixo).
//
// Windows bloqueado (Win+L): nos notebooks com Modern Standby, a tela apaga ~1 min depois de bloquear
// e o Windows entra em espera, congelando o jogo. "Farmar com o Windows bloqueado" segura o PC fora da
// espera SÓ enquanto ele estiver bloqueado (a tela apaga normalmente); desbloqueou, volta ao normal.
// Fechar a tampa ou "Suspender" pelo menu continuam dormindo — o pedido só impede a espera por ociosidade.
let awakeId = null;
let keepAwake = false;
let locked = false;
const lockFarm = () => (loadCfg() || {}).lockFarm !== false;
function applyAwake() {
  const on = keepAwake || (locked && lockFarm());
  if (on && awakeId === null) awakeId = powerSaveBlocker.start('prevent-app-suspension');
  if (!on && awakeId !== null) { powerSaveBlocker.stop(awakeId); awakeId = null; }
}
function setKeepAwake(on) { keepAwake = !!on; applyAwake(); }
ipcMain.handle('power:keepAwake', (_e, on) => { setKeepAwake(on); return awakeId !== null; });

function sendPower(msg) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('power', msg);
}
function watchPower() {
  // Voltou da suspensão/hibernação ou desbloqueou a tela: a interface cutuca a reconexão de cada conta.
  powerMonitor.on('resume', () => sendPower({ type: 'resume' }));
  powerMonitor.on('lock-screen', () => { locked = true; applyAwake(); sendPower({ type: 'away', away: true }); });
  powerMonitor.on('unlock-screen', () => { locked = false; applyAwake(); sendPower({ type: 'unlock' }); });
  // "Ausente": tela bloqueada, launcher minimizado ou 5 min sem mexer no PC (usado pelo "Sem cena quando ausente").
  let last = null;
  setInterval(() => {
    const win = mainWin;
    const state = powerMonitor.getSystemIdleState(300); // 'active' | 'idle' | 'locked' | 'unknown'
    const away = state === 'idle' || state === 'locked' || !!(win && win.isMinimized());
    if (away !== last) { last = away; sendPower({ type: 'away', away }); }
  }, 15000);
}
// RAM por conta (MB) e total do app.
ipcMain.handle('metrics:get', () => {
  const byPid = new Map(app.getAppMetrics().map((m) => [m.pid, m.memory.workingSetSize / 1024]));
  const total = [...byPid.values()].reduce((a, b) => a + b, 0);
  const accounts = PARTITIONS.map((part) => {
    const ses = session.fromPartition(part);
    const pids = new Set(
      webContents.getAllWebContents()
        .filter((w) => w.session === ses && w.getType() === 'webview' && !w.isDestroyed())
        .map((w) => w.getOSProcessId())
    );
    let mb = 0;
    pids.forEach((pid) => (mb += byPid.get(pid) || 0));
    return mb;
  });
  return { total, accounts };
});

// Limpa só o cache HTTP (não mexe em login/localStorage) para não crescer em disco/RAM.
function clearCaches() {
  PARTITIONS.forEach((p) => session.fromPartition(p).clearCache().catch(() => {}));
}

// Grava no disco os dados das contas (login, preferências). O Chromium faz isso sozinho de tempos em
// tempos; forçar aqui garante que nada se perca se o Windows desligar ou o launcher for fechado à força.
function flushStorage() {
  PARTITIONS.forEach((p) => {
    const ses = session.fromPartition(p);
    try { ses.flushStorageData(); } catch {}
    ses.cookies.flushStore().catch(() => {});
  });
}

// Identifica-se como Chrome comum (com "Electron/..." no user agent o captcha da Cloudflare reprova).
const CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;

// Permissões do navegador que o jogo pode usar; o resto (câmera, microfone, localização...) é negado.
const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);

// Rastreadores de anúncio/analytics que a página do jogo carrega. Não fazem parte da jogabilidade
// (o jogo já trata a ausência deles); bloquear economiza RAM, CPU e rede em cada conta.
const TRACKERS = [
  '*://*.googletagmanager.com/*',
  '*://*.google-analytics.com/*',
  '*://analytics.google.com/*',
  '*://*.doubleclick.net/*',
  '*://connect.facebook.net/*',
  '*://*.facebook.com/tr*',
];

function hardenSession(ses, blockTrackers) {
  ses.setUserAgent(CHROME_UA);
  ses.setSpellCheckerEnabled(false); // sem corretor ortográfico: não carrega dicionários na memória
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(ALLOWED_PERMISSIONS.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
  if (blockTrackers) ses.webRequest.onBeforeRequest({ urls: TRACKERS }, (_d, cb) => cb({ cancel: true }));
}

function createWindow() {
  const win = (mainWin = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#111113',
    title: 'Launcher Alt: PokeIdle',
    // Barra de título integrada à barra de ferramentas (botões do Windows desenhados por cima).
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#161618', symbolColor: '#a1a1a6', height: 52 },
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload', 'ui-preload.js'),
      webviewTag: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  }));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => { if (flutuante && !flutuante.isDestroyed()) flutuante.close(); });
  win.on('page-title-updated', (e) => e.preventDefault());
  // Se a própria interface cair, recarrega a janela; as contas voltam com login e automações.
  win.webContents.on('render-process-gone', (_e, d) => {
    diag(`interface caiu (${d.reason}, código ${d.exitCode}) — recarregando a janela`);
    if (d.reason !== 'clean-exit' && !win.isDestroyed()) setTimeout(() => win.reload(), 1000);
  });

  // Só em desenvolvimento: salva uma imagem da própria janela (LAUNCHER_SNAPSHOT=caminho.png).
  if (!app.isPackaged && process.env.LAUNCHER_SNAPSHOT) {
    setTimeout(async () => fs.writeFileSync(process.env.LAUNCHER_SNAPSHOT, (await win.webContents.capturePage()).toPNG()), +process.env.LAUNCHER_SNAPSHOT_MS || 15000);
  }
}

app.on('second-instance', () => {
  const w = mainWin;
  if (w) { if (w.isMinimized()) w.restore(); w.focus(); }
});

app.on('web-contents-created', (_e, contents) => {
  if (contents.getType() === 'window') {
    // A interface do launcher nunca navega nem abre janelas.
    contents.on('will-navigate', (e) => e.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));

    // Todo <webview> é validado aqui: só o jogo, sempre com o nosso preload e isolado.
    contents.on('will-attach-webview', (e, webPreferences, params) => {
      if (!isGameUrl(params.src) || !PARTITIONS.includes(params.partition)) return e.preventDefault();
      webPreferences.preload = GAME_PRELOAD;
      // Sem "pop-up" (Picture-in-Picture): dentro do launcher ele derrubava a janela. Sem a API,
      // o jogo usa o cartão dentro da própria página.
      webPreferences.disableBlinkFeatures = 'DocumentPictureInPictureAPI'; // o PiP de vídeo é desligado no game-preload
      webPreferences.sandbox = true;
      webPreferences.contextIsolation = true;
      webPreferences.nodeIntegration = false;
      webPreferences.nodeIntegrationInSubFrames = false;
      delete webPreferences.preloadURL;
    });
  }

  if (contents.getType() === 'webview') {
    contents.setBackgroundThrottling(false);
    // Queda do processo de uma conta: anota o motivo (falta de memória, travamento...) no diagnóstico.
    contents.on('render-process-gone', (_e, d) => {
      const conta = PARTITIONS.findIndex((p) => session.fromPartition(p) === contents.session) + 1;
      let ram = '';
      try { ram = ` · app usando ${Math.round(app.getAppMetrics().reduce((s, m) => s + m.memory.workingSetSize, 0) / 1024)} MB`; } catch {}
      diag(`conta ${conta}: o jogo caiu (${d.reason}, código ${d.exitCode})${ram}`);
    });
    // Travado no Pokeidle: a página principal nunca sai de pokeidle.io (login social etc. é bloqueado).
    const lock = (e, url) => { if (!isGameUrl(url)) e.preventDefault(); };
    contents.on('will-navigate', lock);
    contents.on('will-redirect', lock);
    // Links externos do jogo (Discord, termos...) abrem no navegador padrão.
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
  }
});

app.whenReady().then(async () => {
  app.userAgentFallback = CHROME_UA;
  const cfg = loadCfg() || {};
  const sessions = PARTITIONS.map((p) => session.fromPartition(p));
  sessions.forEach((ses) => hardenSession(ses, cfg.blockTrackers !== false));
  // A extensão precisa estar carregada antes de as contas abrirem (ela entra no começo da página).
  // A extensão /hunt das versões 1.1.x parou de funcionar com o jogo e saiu: apaga o que sobrou dela.
  fs.rm(path.join(app.getPath('userData'), 'extensions'), { recursive: true, force: true }, () => {});
  setKeepAwake(cfg.keepAwake === true); // desligado por padrão: o launcher não impede o PC de dormir
  watchPower();
  diag(`launcher ${app.getVersion()} aberto · Electron ${process.versions.electron} · ${Math.round(require('os').totalmem() / 1073741824)} GB de RAM no PC`);
  createWindow();
  setInterval(clearCaches, 30 * 60 * 1000);
  setInterval(flushStorage, 60 * 1000);
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on('before-quit', flushStorage);
app.on('window-all-closed', () => app.quit());
