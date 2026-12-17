/**
 * Ponte do relatório flutuante: só recebe os números da interface e manda três ações
 * (fechar, alternar o modo mini, voltar ao launcher). Não fala com o jogo.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flutuante', {
  onDados: (cb) => ipcRenderer.on('dados', (_e, d) => cb(d)),
  onModo: (cb) => ipcRenderer.on('modo', (_e, mini) => cb(mini)),
  acao: (nome) => ipcRenderer.send('flutuante:acao', String(nome)),
});
