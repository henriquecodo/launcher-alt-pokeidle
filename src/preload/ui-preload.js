/**
 * Ponte mínima entre a interface do launcher e o processo principal.
 * A interface não tem acesso ao Node.js; só a estas funções.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('launcher', {
  loadCfg: () => ipcRenderer.invoke('cfg:load'),
  saveCfg: (d) => ipcRenderer.invoke('cfg:save', d),
  openExternal: (u) => ipcRenderer.invoke('open:external', u),
  metrics: () => ipcRenderer.invoke('metrics:get'),
  engineSource: () => ipcRenderer.invoke('engine:source'),
  keepAwake: (on) => ipcRenderer.invoke('power:keepAwake', on),
  // Avisos de energia: { type: 'resume' | 'unlock' | 'away', away? }
  onPower: (cb) => ipcRenderer.on('power', (_e, msg) => cb(msg)),
  // Diagnóstico: uma linha no diagnostico.log; e abrir a pasta dele.
  diag: (linha) => ipcRenderer.invoke('diag:log', linha),
  diagAbrir: () => ipcRenderer.invoke('diag:abrir'),
  // Dados do mercado e do sniper (arquivos próprios: só 'mercado' e 'sniper').
  atencao: () => ipcRenderer.send('janela:atencao'),
  dadosLer: (nome) => ipcRenderer.invoke('dados:ler', nome),
  dadosSalvar: (nome, dados) => ipcRenderer.invoke('dados:salvar', nome, dados),
  // Relatório flutuante: abre/fecha, recebe os números e avisa quando é fechado.
  flutuanteAlternar: () => ipcRenderer.invoke('flutuante:alternar'),
  flutuanteDados: (d) => ipcRenderer.send('flutuante:dados', d),
  onFlutuante: (cb) => ipcRenderer.on('flutuante', (_e, msg) => cb(msg)),
});
