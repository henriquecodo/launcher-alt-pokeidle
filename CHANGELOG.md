# Changelog

Todas as mudanças relevantes deste projeto ficam registradas aqui.
O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o versionamento segue o [SemVer](https://semver.org/lang/pt-BR/).
As versões 0.x foram as etapas de desenvolvimento antes do lançamento público, todas em 2026-10-06.

## [1.5.5] — 2026-12-17 · Sniper: resultado de verdade, log enxuto e alerta de compra

### Corrigido
- **Radar e Sniper paravam de vez** ("nenhuma conta online e livre para observar" com as 4 contas jogando): se todas as contas ficavam marcadas como "você está usando o Mercado do jogo", nenhuma era lida de novo e a marca nunca saía. Agora ela **vence sozinha** 90 s depois do seu último uso do Mercado do jogo, as contas continuam sendo lidas mesmo sem observadora, e o painel diz o motivo real da pausa.
- **O resultado das compras nunca aparecia** (nem "comprou", nem "perdeu"): as respostas do servidor sem o id do anúncio só valiam até 30 s depois de achar o anúncio — mas o pedido sai 2 min depois, no fim da trava. Agora **cada conta resume o resultado na própria página**, 9 s depois do pedido: comprou, perdeu o sorteio, o jogo recusou (com o motivo, que agora é lido) ou não respondeu.
- Eventos lidos duas vezes (dois ciclos na mesma conta) não repetem mais linhas no registro.

### Alterado
- **Registro enxuto:** por anúncio, 1 linha "achou", 1 linha "pedido enviado por N contas: …" e **1 linha de resultado** — "COMPROU — as outras contas param aqui" na conta que levou, ou "ninguém comprou — motivo". Sem uma linha por tentativa por conta.
- Quando uma conta compra, as outras param de reenviar o pedido daquele anúncio.

### Adicionado
- **"!" verde no card da conta que comprou** (fica até você clicar; o clique abre o registro do Sniper) e a **barra de tarefas pisca** se o launcher estiver minimizado ou atrás de outra janela.

## [1.5.4] — 2026-12-17 · Hotfix: botão Mercado e XP/h

### Corrigido
- **Botão "Mercado" não abria** (e o resto do Mercado, Sniper e Pokébolas não iniciava): a inicialização da interface podia rodar antes de o `mercado.js` terminar de carregar e parava no meio. Agora ela espera todos os scripts da página, e uma falha no Mercado nunca derruba o resto.
- **XP/h e "nesta sessão" sem número:** desde a v1.563 o jogo mostra a barra de XP só em porcentagem. O launcher passa a ler o XP do nível pelos números que o servidor manda (`xp`, `xpNivel`, `xpProximo`), sem depender do texto da tela; o texto da barra fica só como reserva.

## [1.5.3] — 2026-12-17 · Radar e Sniper sempre de pé, com gráficos

### Adicionado
- **Gráficos no Mercado** (aba Agora): vendas por hora e índice do mercado por hora nas últimas 24 h; clique numa linha da tabela para ver o preço dela (mediana por hora) em 48 h, com a referência tracejada. Passe o mouse para ver os números.
- **Saúde no topo do painel:** "Radar" e "Sniper" com bolinha verde e há quanto tempo foi a última leitura/busca; laranja com o motivo se pararem (ex.: nenhuma conta online). Parou de verdade? Um aviso aparece na tela e vai para o diagnóstico (no máximo 1 a cada 10 min).

### Corrigido
- Uma conta travada (recarregando, sem memória) podia deixar o sniper **parado para sempre** sem avisar: toda leitura agora tem tempo limite de 12 s, a conta que não respondeu fica 1 min de fora (outra assume a observação) e um vigia libera qualquer volta presa há mais de 45 s.
- A atualização automática do painel não apaga mais um número que você está digitando.

## [1.5.2] — 2026-12-17 · Sniper do RMT mais simples

### Alterado
- **Itens do RMT no Sniper: uma regra só.** "Comprar quando estiver X% mais barato que o preço normal" (padrão 50%; quem usava a 1.5.1 tem a configuração convertida). O **preço normal** é o menor entre a média de 7 dias do jogo e a mediana das vendas das últimas 24 h: se o item inteiro está caindo, o normal cai junto e só o anúncio fora da curva (preço errado) é comprado.
- O painel mostra, para os itens mais vendidos, o preço normal e **até quanto o sniper paga** (já respeitando o seu limite por compra).
- O limite por compra deixa claro que vale para o anúncio inteiro (preço × quantidade). Texto do painel mais curto.

## [1.5.1] — 2026-12-17 · Hotfix: Sniper pelo preço do mercado

### Alterado
- **Pokémon no Sniper pelo preço do MERCADO, não do NPC.** Regra principal: **qualquer pokémon anunciado em moedas até X** (padrão 5M) — os mais fracos que se anunciam (nota 3,5+) vendem por ~23–25M, então abaixo disso qualquer um compensa; o painel mostra a mediana atual das vendas de pokémon para você calibrar. Continua a regra da espécie (até X% da mediana das vendas dela), que pega os caros anunciados com um zero a menos. Sai o critério do valor de venda ao NPC.

## [1.5.0] — 2026-12-17 · Mercado ao vivo, Sniper, Pokébolas automáticas e Relatório flutuante

O jogo chegou à v1.555 e tirou um arquivo que o motor importava (`herdar-golpes-orre.mjs`): com isso o "Onde caçar?", a Caça shiny e o Gold → Gemas pararam de funcionar. Esta versão conserta isso e traz as ferramentas novas.

### Corrigido
- **Onde caçar? / Caça shiny / Gold → Gemas voltaram.** O motor carrega cada módulo do jogo separado: só os essenciais de cada função podem parar o cálculo, e um arquivo que o jogo remover vira um passo pulado (o diagnóstico registra qual). Motor na versão 6.
- **Contas fechando sozinhas em PC mais fraco:** o limite de memória JavaScript por conta subiu de 1 GB para 2 GB (o jogo cresceu e contas batiam no teto e caíam).

### Adicionado
- **Mercado** (botão na barra): vendas da última hora (moedas e Gemas), mediana de cada item/espécie contra a referência (média de 7 dias do jogo para itens; mediana guardada para pokémon) e um **índice do mercado** (em alta / em baixa / estável). Uma conta consulta o histórico global de vendas do jogo 1 vez por minuto e as médias de 7 dias a cada 10 min; guarda 48 h.
- **Sniper** (aba do Mercado, desligado por padrão): a cada 8 s (mínimo 5) a conta observadora alterna os anúncios de pokémon "mais recentes" e de "menor preço" (pega também anúncio antigo que teve o preço baixado) e lê o menor anúncio de todos os itens pelo resumo do RMT, buscando os vendedores só dos itens baratos; se uma página vier inteira de anúncios novos, pede a seguinte. Acha os preços errados — pokémon abaixo de X% do valor de venda ao NPC (o "zero a menos") ou da mediana da espécie, e itens abaixo de X% da média de 7 dias (pedras de evolução ficam fora). Modo "só avisar" ou "avisar e comprar": a compra é agendada DENTRO da página de cada conta escolhida, no relógio do servidor — 1º pedido 0,12 s depois da trava de 2 min do anúncio, reforços em +0,7 s e +1,5 s só se o jogo ainda não confirmou —, dentro dos 3 s do sorteio do jogo. Limite por compra em moedas e, se ligar, em Gemas. **Registro** de tudo: o que achou, quem pediu, quem entrou no sorteio, quem comprou e por quanto, e as recusas do servidor. Nunca compra das suas próprias contas.
- **Pokébolas automáticas** (aba do Mercado): "quando tiver menos de X, comprar Y" da bola que você escolher, pelo Market do jogo, nas contas escolhidas; sem moedas, só avisa.
- **Relatório flutuante** (botão ao lado do Mercado): uma janelinha por cima de tudo com cada conta — online, XP/h, XP da sessão, ouro/h, shinies vistos e capturados, drops raros e RAM — e uma faixa mini. Lembra a posição.
- **Modo ULTRA por conta** (raio no card): liga o Modo ULTRA Economia do próprio jogo (o jogo vira uma caixa de texto, o mais leve que existe; a caça continua). O vigia de "XP parado" não age nessas contas.
- **Registro de diagnóstico** (Ajustes → "Abrir o registro de diagnóstico"): cada recarga e cada queda de conta com o motivo e a memória do momento, em `diagnostico.log`.

### Alterado
- O coletor passa a guardar também os anúncios da vitrine, o histórico global, os eventos de compra/sorteio, a hora do servidor e o estoque de pokébolas.
- Todo envio do launcher pelo socket do jogo passa por um freio (no máximo 6 mensagens a cada 3 s por conta), e a conta em que você estiver usando o mercado não é usada para consultas.
- "Gold → Gemas" na barra virou só ícone (também está no troféu de cada conta).

## [1.4.1] — 2026-11-19 · Hotfix: Gold → Gemas sem as pedras de evolução

### Corrigido
- O "Gold → Gemas" punha no topo as **pedras de evolução de tipo** (Fire, Water, Leaf…, que caem de qualquer pokémon e servem para evoluir no Nv 40/80). Elas têm mercado em moedas, não em Gemas: agora ficam fora da conta, pela lista de pedras do próprio jogo (`pedras-evolucao.mjs`), e a aba diz quantas ficaram de fora. Boss Token, Shiny Stone, Mega Stone, Beast Ball e os fragmentos continuam.
- Motor "Onde caçar?" na versão 5.

## [1.4.0] — 2026-11-19 · Gold → Gemas e a Outland nova

O jogo chegou à v1.443: a Outland ganhou 40 tiers, o Boss Token passou a cair 5× menos e a venda de item por Gemas no RMT tem taxa fixa.

### Adicionado
- **Gold → Gemas** (botão na barra e aba **RMT** do painel): abriu o RMT em qualquer conta, o launcher lê os preços que o jogo recebeu e mostra qual item comprar com moedas para vender por Gemas. Compra pelo menor anúncio em moedas; venda pelo menor entre o anúncio atual em Gemas e a média paga nos últimos 7 dias, menos a taxa do jogo (15% para item, sobre o total da venda — `taxa-mercado.mjs`). Ordena por Gemas líquidas por 1 milhão de moedas, com as unidades vendidas na semana; item sem venda por Gemas fica no fim.
- **Osso de Sacrifício** na renda da Outland (e na medida dos drops reais).

### Alterado
- **Outland com 40 tiers** (Nv 150 a 65.000, ×1 a ×20): o tier que vale e o próximo saem do módulo do jogo (`outland-tiers.mjs`), que também converte os ids antigos 1–8.
- Drops da Outland calculados como o analisador do próprio jogo: chance × multiplicador do tier, sem o bônus de loot. As chances (Boss Token 0,01%, fragmentos 0,0004%) vêm do jogo.
- Renda da Outland com a taxa real de venda de item por Gemas (15% fixos; as faixas 13/10/7,5% agora valem só para pokémon).
- Os preços da renda passam a vir dos dados do RMT (anúncio atual e média de 7 dias) em vez da leitura da tela.
- Motor "Onde caçar?" na versão 3.

## [1.3.0] — 2026-11-06 · Caça shiny

### Adicionado
- **Caça shiny** (terceira aba do "Onde caçar?"): a melhor hunt para capturar um shiny com o pokémon em campo e a chance de conseguir em 1, 7 e 30 dias, com a **Beast Ball** e com a **melhor bola que se compra com ouro**. Segue as regras do Pokepédia: o brilho é sorteado em cada bola (uma por corpo, `chanceShiny` do jogo), o shiny que escapa vai embora com o corpo, a captura depende do estágio evolutivo da espécie (1º estágio é a mais fácil) e na Outland o shiny não rola. Mostra o tempo médio com Capture Boost e Shiny Secret Lure, as bolas por dia e o custo em ouro comparado com o ouro que a hunt dá.
- A chance de captura usa as funções do próprio jogo (`captura-degrau.mjs` e `teto-captura.mjs`) e bate com a tabela do Pokepédia (Beast Ball: 2,93% · 2,35% · 1,88%).

### Alterado
- Motor "Onde caçar?" na versão 2: uma conta com o motor antigo já carregado recebe o novo sozinha.

## [1.2.0] — 2026-11-06 · Onde caçar e renda da Outland

O jogo chegou à v1.401 e a extensão "/hunt for PokeIdle" parou de funcionar. O launcher passa a ter a sua própria calculadora.

### Adicionado
- **Onde caçar? próprio** (troféu do card ou **Onde caçar** na barra): simula o pokémon em campo contra cada hunt liberada com as regras de combate do Pokepédia — STAB, efetividade com a ampliação da hunt, cooldown de cada golpe, Investida, IV de Velocidade, HP e dano multiplicados dos selvagens — e as funções de XP/ouro do próprio jogo, importadas ao vivo de `pokeidle.io/shared/`. Top 10 por XP/h, com abates/h e risco. O motor só é injetado quando você abre o painel, e o catálogo sai da memória 3 min depois.
- **Ritmo medido:** depois de 10 min na mesma hunt, o launcher lê a prancheta de sessão do jogo (`sessao-hunt:<nick>`) e guarda os abates/h reais daquela conta naquela hunt; as hunts ainda não medidas usam a mediana das medidas da conta.
- **Outland & renda:** Bronze Boss Tokens e fragmentos (Chave, Shiny Stone, Bicicleta) por dia na Outland mais rápida para o seu pokémon, com o tier atual e o bônus de loot; em Gemas já sem a taxa do Mercado, em USDT e em dias até o saque mínimo. Avisa quando o nível já libera um tier melhor e mostra os drops reais medidos em cada hunt.
- **Preços do Mercado da Comunidade:** abriu o mercado (Fragmentos ou Boss Tokens) em qualquer conta, o launcher guarda o menor anúncio de cada item.

### Alterado
- "Ir para" acompanha os rótulos novos do jogo (Pokedex sem acento, **Mini Games**) e compara sem acento nem caixa.

### Removido
- A extensão /hunt, o ajuste dela e a conferência diária na Chrome Web Store. A pasta `extensions` antiga é apagada ao abrir.

## [1.1.1] — 2026-10-19 · Hotfix: farm que não para

O farm do Pokéidle roda no **servidor** enquanto a conexão (WebSocket) de cada conta estiver viva; o jogo pinga a cada 25 s e o servidor derruba quem fica ~60 s calado. Não existe farm offline: desconectada, a conta perde a hunt em 90 s.

### Corrigido
- **Contas paravam de farmar com o PC ausente.** Em notebooks com *Modern Standby* (o "S0 Ocioso com Baixo Consumo" do Windows — em muitos, o único "sono" que existe), quando você fica ausente e a tela apaga o Windows entra em espera e **congela os programas comuns**: a conexão cai e o servidor para a hunt. Nenhum programa farma nesse estado. O launcher agora **reconecta tudo na volta** e oferece **"Não deixar o PC dormir"** para quem quer farmar ausente (só a tela apaga).
- Proteção extra contra a economia de timers de página escondida (`IntensiveWakeUpThrottling`, `QuickIntensiveWakeUpThrottlingAfterLoading`, `UseEcoQoSForBackgroundProcess`). Testado: com o launcher minimizado por 8 min os timers das contas seguem a cada 10 s, com ou sem essa proteção — minimizar nunca foi o problema.
- **Volta do sono/hibernação e desbloqueio da tela:** o launcher cutuca a reconexão de todas as contas na hora (em escadinha), em vez de esperar o jogo perceber.
- **/hunt parado na versão 1.0.1:** o atualizador baixava versões novas mas continuava carregando a antiga. Agora a versão é escolhida pelo que está no disco e a nova é buscada antes de carregar.

### Adicionado
- **Vigia de conexão:** 90 s sem nenhuma mensagem do servidor → "cutucão" de reconexão; se em 1 min não voltar → recarrega a conta. Conta aberta em outro lugar ("Jogar aqui") nunca é tomada de volta sozinha, e o card mostra "aberta em outro lugar" / "reconectando…".
- **Sem cena quando ausente** (ligado por padrão): com o PC ausente (5 min sem uso ou tela bloqueada) ou o launcher minimizado, tira a cena das contas — menos RAM/CPU, a caça continua — e religa na volta, só onde o launcher desligou.
- **Farmar com o Windows bloqueado** (ligado por padrão): ao bloquear com Win+L, o launcher pede ao Windows para não entrar em espera por ociosidade enquanto estiver bloqueado (a tela apaga normalmente) — no Modern Standby, a tela apagar depois do bloqueio punha o PC em espera e congelava o jogo. Desbloqueou, o pedido sai. Tampa fechada e "Suspender" continuam dormindo.
- **Não deixar o PC dormir** (opcional, desligado por padrão): o mesmo pedido, o tempo todo.

### Alterado
- **/hunt desligado por padrão** e, quando ligado, só na conta principal (ou em todas, se escolher): ele pré-carrega ~4 MB de dados do jogo e reprocessa cada pacote em cada conta onde roda.

## [1.1.0] — 2026-10-13 · Acompanhando o jogo

O jogo atualizou (v1.275): o guia virou a extensão oficial "/hunt for PokeIdle", entrou um aviso de cookies e a cena do Modo Economia ganhou botões próprios.

### Adicionado
- **/hunt oficial embutido:** a extensão "/hunt for PokeIdle" (indicada pelo jogo nos comandos `/guia` e `/hunt`) é baixada da Chrome Web Store, conferida (só pode rodar em `pokeidle.io`) e carregada em todas as contas. O troféu do card e o botão **/hunt** da barra abrem o "Onde caçar?". Atualização da extensão conferida 1×/dia. Ajuste para desligar.
- **Saúde das contas:** "Destravar conta parada" (XP parado por 15 min → recarrega) e "Atualização preventiva" (F5 a cada 2/4/6/12 h, padrão 6 h, contas com 3 min de diferença). Nenhum dos dois age se você mexeu na conta nos últimos 10 min.
- **Animação a 30 FPS** (ligada por padrão): a cena é desenhada na metade dos quadros; o jogo move tudo pelo tempo, então a caça não muda.
- **Modo Economia em massa** no menu Automações.
- Com "Bloquear rastreadores" ligado, o novo aviso de cookies do jogo é respondido com "Recusar" (só se ainda não houver escolha).

### Corrigido
- Ligar/desligar a cena às vezes travava até reiniciar o launcher: ele regravava `cfg-economia` a cada 2 s e brigava com o botão "Ligar a cena" do jogo. Agora o jogo guarda a escolha e o launcher usa os botões dele (`#hunt-eco`, `#arena-eco`, `#eco-sair`).
- O som também deixou de ser regravado a cada 2 s: o launcher aplica o mudo uma vez e o jogo passa a mandar.

### Removido
- "Melhores hunts" via Guia HardToCapture (o site saiu do ar e foi substituído pela extensão). Saem junto a leitura da ficha do pokémon e de VIP/evento, que rodava a cada 2 s em cada conta.

## [1.0.0] — 2026-10-06 · Lançamento

Primeira versão pública: tudo das versões 0.x reunido, com a base testada numa noite inteira de farm com várias contas.

### Adicionado
- Repositório open-source (licença MIT) com README, política de segurança, avisos de terceiros e build automático do executável no GitHub Actions (com SHA-256 publicado em cada release).

## [0.8.1] — Hotfix: pop-up

### Corrigido
- O modo "pop-up" do jogo derrubava o launcher. A Picture-in-Picture de documento (`DocumentPictureInPictureAPI`) é desligada em cada conta e a de vídeo é removida pelo preload; sem elas o jogo usa o cartão dentro da página.

### Adicionado
- Recuperação automática: se o processo do jogo de uma conta cair (`render-process-gone`), só aquele card recarrega; se a interface cair, a janela recarrega.

## [0.8.0] — Melhores hunts

### Adicionado
- Painel **Melhores hunts** por conta: top 5 de hunts (XP/h, dinheiro/h, nível, região, selo) e nível seguro de farm, calculados pela aba "Onde caçar" do Guia HardToCapture.
- Leitura da ficha do pokémon quando ela é aberta no jogo, além de VIP e bônus de evento.
- Consulta ao guia em uma sessão própria (`persist:guia`), escondida, sem preload, travada no domínio do guia e fechada logo após a leitura. Resultado guardado por 30 min ou até a ficha/nível mudarem.

## [0.7.0] — Sempre logado

### Adicionado
- Contas continuam logadas entre aberturas: cópia de segurança da sessão do jogo, devolvida quando o jogo a descarta por falha passageira (e apagada quando você clica em **Sair**). Ajuste **Manter contas logadas**.
- Abertura escalonada das contas (uma a cada 3 s).
- Recarga automática quando o captcha do login falha (até 3 vezes a cada 5 min).
- Bloqueio de rastreadores de anúncio/analytics (Google Analytics, Tag Manager, DoubleClick, Pixel do Facebook), com ajuste para desligar.
- Mudo por conta também desliga o som dentro do jogo (`cfg-som`).

### Alterado
- Dados das contas gravados em disco a cada minuto e ao fechar (`flushStorageData`).
- Corretor ortográfico e back-forward cache desligados para economizar memória.

## [0.6.0] — Open-source

### Alterado
- Código reorganizado em `src/` (processo principal, preloads, interface, assets).
- Electron atualizado de 33 para 44.

### Segurança
- `sandbox`, `contextIsolation` e sem `nodeIntegration` na interface e em todas as contas.
- Validação de todo `<webview>` no processo principal (`will-attach-webview`), com o preload imposto pelo launcher.
- Permissões sensíveis negadas (câmera, microfone, localização, notificações).
- Interface sem navegação nem janelas, com Content-Security-Policy `default-src 'none'`.
- Removida a porta de depuração usada no desenvolvimento.

## [0.5.0] — Visual macOS

### Alterado
- Interface redesenhada: grafite neutro, ícones vetoriais (estilo Lucide) no lugar de emojis, barra de título integrada à barra de ferramentas.
- Seletor de contas deslizante, switches no estilo iOS, menus com animação, dicas ao passar o mouse e avisos discretos (toasts).

## [0.4.0] — De 1 a 4 contas

### Adicionado
- Seletor de quantas contas rodar (1 a 4); contas desligadas não criam processo.
- Layout automático: 2×2, principal em destaque com 3, lado a lado com 2.
- Modo otimizado e Night Mode ligados automaticamente em todas as contas.
- Modo Economia do jogo por conta.
- Nomes dos cards salvos; nome padrão trocado pelo nick do jogo.

## [0.3.0] — Captcha e zoom automático

### Corrigido
- O captcha da Cloudflare recusava o login dentro do launcher; as contas passam a se identificar como Chrome comum.

### Adicionado
- Zoom automático que encaixa a HUD inteira do jogo em cada card.
- XP ganho na sessão, por conta e somado, com botão para zerar.
- Botão para abrir o guia do jogo.

## [0.2.1] — Hotfix: navegação

### Corrigido
- "Login com Google" prendia o card numa página fora do jogo. As contas passam a ficar travadas em `pokeidle.io`.

### Adicionado
- Botão **início** em cada card.

## [0.2.0] — Executável e RAM

### Adicionado
- Executável portátil `Launcher Alt - PokeIdle.exe` com ícone da pokébola.
- Gestão de memória: modo low-end do Chromium, limite de heap por conta, limpeza de cache a cada 30 min.
- Farm que não pausa com a janela minimizada ou coberta.
- Monitor de RAM total e por conta, com reinício automático opcional por limite.

## [0.1.0] — Protótipo

### Adicionado
- 4 contas em sessões isoladas (`persist:conta1`…`4`) numa grade 2×2.
- Zoom por painel, XP/h por conta e total, ouro.
- Controle das 5 automações do jogo por conta e em todas, com reaplicação ao logar.
- Atalhos "Ir para" (Mapa, Market, Boss, Pokédex), atualizar e mutar todas.
