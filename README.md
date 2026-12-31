# OpenDeck Hub

Hub de jogos de baralho para 2 a 4 pessoas, direto no navegador. Jogos: **tressete** (2 jogadores, ou 4 em duplas), **batidinha** (pife ou cacheta, de 2 a 4 jogadores) e **buraco** (2 jogadores ou 4 em duplas).

```
npm install
npm run dev       # desenvolvimento
npm run dev:lan   # desenvolvimento, acessível por outros aparelhos na mesma rede
npm run web       # o site completo no PC, com salas hospedadas pelo navegador (porta 5190)
npm run deploy    # publica o serviço de apresentação na Cloudflare
npm run host      # hospeda partidas em rede pelo PC (porta 5180)
npm test
npm run test:browser   # joga em cada visualização, no Chrome instalado (aceita um filtro: -- tressete)
npm run android   # gera o APK de teste do app Android
npm run build     # versão para o PC e o app (dist); a do site é build:web (dist-web)
```

## Organização

- `src/core`: modos de dar as cartas (`deal.ts`), sorteios de lugares e de quem começa (`draw.ts`), cartas (um ou dois baralhos, com ou sem coringas), embaralhamento, vazas, trincas e sequências na mão (`melds.ts`), jogos baixados na mesa, com curinga (`laidMelds.ts`), e `Match`, a partida autoritativa. Não conhece tela nem rede.
- `src/games`: um módulo por jogo, implementando `GameModule`; `index.ts` lista os jogos do hub.
- `src/ui`: `CardScene` move e vira cartas, e `deck.ts` posiciona o monte (embaralhar, cortar), para qualquer jogo; `BaseTable` tem o que é igual em toda mesa (placar, nomes, avisos, mãos, arraste, visualizações, posição das ações, distribuição e fila de animações), `tableFrame.ts` divide a tela e põe os jogadores em volta da mesa, igual em todo jogo e visualização (deitada, a mão fica embaixo, a mesa em cima e as ações em uma coluna ao lado), `tableCamera.ts` inclina, gira e aproxima a mesa em 3D e 2.5D (as contas ficam em `camera.ts`), `TresseteTable`, `BatidinhaTable` e `BuracoTable` são as mesas (`buracoLayout.ts` divide a mesa do buraco entre os jogadores e arruma os jogos baixados, `buracoInspector.ts` abre um jogo ou o lixo para ver de perto, `buracoMelds.ts` e `buracoPiles.ts` desenham os jogos baixados e os montes, `buracoSeparated.ts` guarda as batidas separadas, `buracoPrompt.ts` escolhe o texto e os botões da vez, `buracoOptions.ts` tem as opções do menu, `buracoResult.ts` mostra os pontos da rodada, `buracoMoments.ts` volta a mesa um passo para animar, e `handLayout.ts` cuida da mão em leque; `tableMenu.ts` tem as opções de cada aparelho, como a forma da mão e a tela cheia), e `tables.ts` liga cada jogo à sua mesa. Fora da mesa, `navigation.ts` liga as telas ao histórico do navegador (o botão de voltar anda por elas), e cada tela é um arquivo: `home.ts`, `gamePages.ts` (jogo, regras e nomes), `joinPage.ts` (entrar em uma sala), `youPage.ts` (nome e cartas) `lobby.ts` (a sala, com os lugares em volta da mesa) e `network.ts` (a conexão, entre a sala e a mesa).
- `src/net`: `Room` é a sala (lugares, partida, reconexão) e roda só no host, sem depender de Node; `HostClient` é a conexão de cada jogador, sobre um canal WebSocket (`pipe.ts`) ou WebRTC (`rtc.ts`, ou `qrLink.ts` quando a apresentação é por QR code, no formato de `qrSignal.ts`); `WebHost` hospeda a sala na página do anfitrião.
- `signal`: serviço que apresenta os celulares uns aos outros (Cloudflare Worker). A partida não passa por ele.
- `pwa`: o que torna o site instalável e disponível sem internet.
- `server`: liga a sala a um WebSocket no PC, para desenvolvimento ou para jogar sem o app.
- `android`: app que hospeda a sala. A `Room` roda na página do app (`src/net/appHost.ts`); o plugin nativo `LanHost` só cuida da rede, com um servidor HTTP e WebSocket próprio (`LocalServer.java`).
- `src/assets`: artes das cartas, uma pasta por baralho. Cada jogador escolhe o seu, só no próprio aparelho (`cardArt.ts`, `deckPicker.ts`). Origem, licença e como incluir outro: [src/assets/README.md](src/assets/README.md).

A cena recebe a posição final de cada carta e anima a diferença. Cada carta mantém o mesmo elemento a partida toda: `Placement.from` diz qual carta vira qual (do monte para a mão, da mesa para as vazas).

Cada lugar recebe só a própria visão da partida (`viewFor` e `eventFor`), então as cartas dos outros nunca saem do host.

## Incluir um jogo

1. Escreva as regras em `src/games/<jogo>/rules.ts`, como um `GameModule`. `seatOptions` diz quantos podem jogar; `partners`, se há duplas; e `settings`, o que se escolhe antes de começar (pontos, vidas, cartas na mão). Inclua nele `drawSettings` e use `firstDealer` no `setup`, para o jogo ter os sorteios.
2. Inclua o módulo na lista de `src/games/index.ts`.
3. Crie a mesa, estendendo `BaseTable`, e registre em `src/ui/tables.ts`.
   As cinco visualizações já vêm prontas: em `place`, passe as cartas da mesa por `onCloth` e as mãos por `seatHands`. Para arrastar, ligue `sortable` e defina `dropArea` e `drop` (da mão para a mesa) e `dragSource` (de uma pilha para a mão).
4. Diga como cada jogada aparece em **Últimas jogadas** (`src/games/notes.ts`) e quem venceu, para o histórico (`src/games/outcome.ts`).
5. Dê a ele uma capa (cor, cartas e uma frase) em `src/ui/covers.ts`.

A sala, a página do jogo, a reconexão e a partida salva funcionam sem mudanças.

## Na mesa

Vale para todos os jogos:

- **Visualizações**: o botão no alto alterna entre 2D, Clássica, 3D, 2.5D e Arena. Em 3D, arraste o fundo para girar e inclinar, e use dois dedos ou a roda do mouse para aproximar. A escolha vale para todos os jogos, só naquele aparelho.
- **Arrastar**: mude a ordem da mão, jogue ou descarte levando a carta até a mesa, e compre trazendo a carta da pilha para a mão. Tocar continua funcionando.
- **Últimas jogadas**: no menu ☰, o que cada um fez desde que a mesa foi aberta. No tressete, **Ver vazas** abre a mesma lista, com quem jogou cada carta.
- **Menu ☰**: tamanho das cartas, forma da mão, baralho, mãos dos outros e posição das ações com a tela em pé (acima ou abaixo da mão; cada jogo guarda a sua).

Na tela inicial, **Histórico** mostra as partidas terminadas e as vitórias de cada um, só daquele aparelho, e **Cenários de jogo** abre mesas preparadas dos três jogos.

## Embaralhar e dar as cartas

Em cada jogo, a regra **Dar as cartas** diz quantas vão por vez: todas juntas, de 1 em 1, de 3 em 3 ou de 5 em 5. O padrão é 5 no tressete, 3 na batidinha e 1 no buraco.

O anfitrião pode tocar em **Pular animação** enquanto as cartas são dadas, ou ligar **Sempre pular a animação de dar as cartas** nas regras da sala ou no menu da mesa. As duas coisas valem para todos. Com `npm run host`, o anfitrião é quem joga no próprio PC.

## Sorteios

Nas regras de cada jogo, em **Sorteios**. Os dois vêm desligados e valem tanto na sala quanto em um aparelho só. O resultado aparece na mesa quando a partida começa.

- **Sortear lugares e duplas** (na batidinha, só lugares): refeito a cada partida. Com dois jogadores, a opção não aparece.
- **Sortear quem começa**: vale para a primeira rodada; nas seguintes, a vez de dar as cartas passa adiante, como antes. Sem o sorteio, começa o lugar 2.

## Instalar no celular ou no computador

O site é um PWA: instalado, abre em tela própria, pelo ícone, e funciona sem internet.

- **Android e computador** (Chrome, Edge): toque em **Instalar o OpenDeck**, na tela inicial.
- **iPhone e iPad**: Compartilhar > **Adicionar à Tela de Início**. O app instalado não herda o nome nem as partidas salvas no navegador, e o link de uma sala abre no navegador; no app, use **Entrar em uma sala**.
- Sem internet, dá para jogar em um aparelho só ou, na mesma rede, pela ligação por QR code.
- Só vale para o site publicado em HTTPS (ou `localhost`), não para `npm run host`.

Com internet, a página vem sempre da rede, e a versão nova chega sem reinstalar. O service worker é `pwa/sw.js`; `pwa/plugin.ts` inclui nele a lista de arquivos do build. Os ícones ficam em `public/` e são desenhados por `pwa/icons.mjs`.

## Jogar com a CPU

Na página de um jogo, toque em **Jogar com a CPU**. Dá para jogar contra a CPU nos três jogos ou ter uma CPU como parceira no tressete e no buraco. A partida roda no próprio aparelho e pode ser retomada pela tela inicial.

Escolha entre **Fácil**, **Normal** e **Difícil**. Nas duplas, a dificuldade da CPU parceira pode ser escolhida separadamente da dificuldade das adversárias.

No buraco, a CPU Normal e a Difícil planejam a vez inteira e comparam como a mesa fica depois (`src/games/buraco/strategy.ts`): a chance de cada canastra, o risco de alguém bater com cartas ainda na mão e o que o descarte dá aos adversários. Os pesos dessa conta ficam em `WEIGHTS`. Com alguém de fino ou com poucas cartas, inclusive o parceiro, elas baixam os jogos prontos em vez de esperar a canastra. A Difícil também compara mais jogadas e tem memória: conta as cartas que já saíram, lembra as que cada um pegou da pilha ou levantou da mesa e o que descartou. As duas só usam o que um jogador atento naquele lugar saberia.

## Jogar pelo site

Um dos jogadores hospeda pelo próprio navegador; ninguém instala nada.

1. O anfitrião escolhe um jogo e toca em **Criar sala**. Os outros tocam em **Entrar em uma sala** e leem o QR code dele ou digitam o código. O link também funciona.
2. Cada um escolhe um lugar; com todos os lugares ocupados, qualquer um começa.

- O serviço em `signal` só ajuda os navegadores a se acharem. Depois as jogadas vão direto entre eles, criptografadas (WebRTC). Sem internet, a partida em andamento continua, mas ninguém entra nem volta.
- O anfitrião precisa manter o jogo na tela. Se sair, a partida pode pausar para todos; ela fica salva no navegador dele e continua quando ele voltar.
- O link da sala é sempre o mesmo naquele navegador. Aberto pelo anfitrião, ele reabre a sala.
- Redes que isolam os aparelhos (visitantes, empresas) podem impedir a conexão. Não há servidor de retransmissão (TURN).

### Ligar por QR code, sem o serviço

Dispensa o serviço de apresentação. O anfitrião toca em **Sem internet** (ou em **Chamar por QR code**, quando o site não tem o serviço) e, para cada convidado:

1. O convidado toca em **Entrar em uma sala** e lê o QR code do anfitrião. Também dá para ler com a câmera do celular e abrir o link.
2. O celular dele mostra outro QR code, que o anfitrião lê na mesma tela.

- Todos precisam estar na mesma rede. A internet só é usada para abrir o site pela primeira vez; depois, ele fica guardado no aparelho.
- Se a ligação falhar, abra **Detalhes da ligação** nos dois aparelhos: mostra os endereços usados e se os testes de rede chegaram ao outro lado, com um botão para copiar.
- Os dois precisam de câmera, e o site, de HTTPS (ou `localhost`).
- Quedas curtas voltam sozinhas. Se alguém recarregar a página ou a ligação se perder, repita a leitura (na mesa, pelo botão de sair, que no buraco fica no menu ☰, em **Ligar de novo quem caiu**); o lugar é o mesmo. Se o anfitrião recarregar, todos se ligam de novo.

Para testar no PC: `npm run web` e abra `http://localhost:5190`. Com várias abas, dê um perfil a cada uma: `http://localhost:5190/?perfil=2#sala=CÓDIGO`. Para chamar celulares, abra a sala pelo IP do PC (`http://<ip>:5190`), senão o QR code aponta para `localhost`.

### Publicar

O site fica no GitHub Pages e o serviço de apresentação na Cloudflare, porque o Pages só entrega arquivos.

1. Serviço: crie uma conta na Cloudflare, rode `npx wrangler login` e `npm run deploy`. Anote o endereço `https://….workers.dev`. Repita o `deploy` só quando `signal/` mudar.
2. No GitHub, em **Settings > Secrets and variables > Actions > Variables**, crie `SIGNAL_URL` com esse endereço.
3. Em **Settings > Pages > Source**, escolha **GitHub Actions**. Cada push na `main` publica o site (`.github/workflows/pages.yml`).

#### Sem serviço nenhum, pela branch `gh-pages`

`npm run deploy:pages` publica pelo PC, sem Cloudflare: as salas funcionam só com a ligação por QR code. Depois do primeiro envio, em **Settings > Pages > Source**, escolha **Deploy from a branch**, `gh-pages` e `/ (root)`, e não crie a variável `SIGNAL_URL`.

Para ter também os códigos de sala, informe o serviço antes (PowerShell): `$env:VITE_SIGNAL_URL = "https://….workers.dev"`.

Se o endereço do site mudar, atualize `ALLOWED_ORIGINS` em `wrangler.jsonc`.

## App Android

Pausado: compila, mas nunca rodou em um aparelho.


O app é só para quem hospeda; os outros entram pelo navegador, com o QR code.

- `npm run android` gera `android/app/build/outputs/apk/debug/app-debug.apk`. Precisa do Android SDK e do JDK 21.
- Com o celular ligado por USB e a depuração ativada, `adb install -r` instala esse arquivo.
- Enquanto a sala está aberta, um serviço com notificação mantém o app ativo com outro app na frente. Fechar o app nos recentes fecha a sala; a partida fica salva.
- `targetSdkVersion` está em 36. Ao subir para 37, o Android passa a exigir a permissão de rede local (`ACCESS_LOCAL_NETWORK`), que o app ainda não pede.

## Jogar em rede pelo PC

1. No PC, `npm run host`, abra `http://localhost:5180`, escolha um jogo e toque em **Jogar em rede**.
2. Os outros, no mesmo Wi-Fi, apontam a câmera para o QR code da sala.
3. Cada um escolhe um lugar; com todos os lugares ocupados, qualquer um começa.

- Quem cai volta para o mesmo lugar, com a mesma mão. Se não puder voltar, outro aparelho pode assumir o lugar.
- A partida fica salva no PC (na pasta temporária do sistema) e continua se o host reiniciar.
- A conexão não é criptografada: use em uma rede de confiança.
- Para testar com várias abas no mesmo navegador, dê um perfil a cada uma: `http://localhost:5180/?perfil=2#rede`.

## Regras do tressete

- Ordem: 3, 2, A, K, J, Q, 7, 6, 5, 4 (o valete vence a dama). Sem trunfo.
- Sentido anti-horário. É obrigatório seguir o naipe puxado, se tiver.
- Ás vale 1 ponto; 3, 2, K, J e Q valem 1/3; a última vaza vale 1. Terços que sobram não contam: são 11 pontos por mão.
- Todas as 40 cartas são distribuídas, de 5 em 5 (dá para mudar em **Dar as cartas**): 10 para cada um em mesa de 4, 20 em mesa de 2. Não há compra.
- Vence quem chegar primeiro a 21 no fim de uma mão. Se os dois lados chegarem, vence a maior; empate leva a outra mão.

Ordem, sentido, alvo e distribuição ficam em `defaultConfig` (`src/games/tressete/rules.ts`).

## Regras da batidinha

- Dois baralhos de 52 cartas, sem curingas. Cada um recebe 9 cartas (ou 6, ou 3) e joga por si.
- Na vez, compre uma carta da pilha de compra ou pegue a do topo da pilha de descarte. Depois, descarte uma carta. Com 3 cartas, só vale comprar. A carta que você pegou da pilha de descarte não pode voltar para ela na mesma vez.
- Trinca: 3 ou 4 cartas do mesmo valor, sem repetir naipe. Sequência: 3 ou mais do mesmo naipe; o ás vem antes do 2 ou depois do rei, sem dar a volta.
- Bate quem combina todas as cartas, descartando a que sobra ou usando também a comprada.
- Furar a fila (opcional): quem avisou que está na boa pode bater com o descarte de outro, fora da vez. Se mais de um puder, a preferência segue a ordem da mesa.
- Cada um começa com 7 ou 10 vidas. Quem não bateu perde 1, ou 2 se a batida usou também a carta extra. Sem vidas, está fora. Em "Uma rodada", quem bate vence.
- O carteador distribui as cartas sem cortar o baralho. A primeira vez é de quem vem depois dele no sentido anti-horário. Quando a pilha de compra acaba, embaralhe os descartes para refazê-la e deixe a carta do topo na pilha de descarte.

## Regras do buraco

O padrão é a variante do grupo: 15 cartas, sem mortos. Tudo o que está marcado com ⚙ muda em "Regras da mesa", na página do jogo. Valores e bônus ficam em `defaultConfig` e `cardPoints` (`src/games/buraco/rules.ts`).

- 2 jogadores, um contra um, ou 4 em duplas. Dois baralhos e 15 ou 11 cartas para cada um ⚙. Sem corte; começa quem joga depois do carteador, no sentido anti-horário.
- Na vez, compre uma carta da pilha de compra ou pegue toda a pilha de descarte. Você pode baixar jogos antes de descartar uma carta.
- **Primeira compra da rodada**. Quem começa decide na hora se fica com a primeira carta ou se a coloca no descarte e compra outra. Depois dessa decisão, a jogada segue normalmente.
- **Pilha de descarte** ⚙. No descarte aberto, todas as cartas ficam à vista e você pode pegar a pilha inteira. Se havia uma única carta, ela não pode voltar para a pilha na mesma vez. No descarte fechado, você só pode pegar a pilha se usar a carta do topo imediatamente em um jogo.
- Jogos: sequências de 3 ou mais do mesmo naipe, com o ás em qualquer ponta ou nas duas, e trincas ⚙, que podem repetir naipe. Os parceiros completam os jogos um do outro.
- Curingas: os 2 e, se a mesa quiser, os coringas ⚙. Um jogo aceita vários ⚙, desde que tenha uma carta que não seja curinga. O 2 do próprio naipe no lugar dele não conta como curinga. Quando o jogo cresce, os curingas mudam de lugar se precisar.
- Canastra: 7 cartas ou mais. Limpa vale 200; suja, com um curinga, 100. Com dois ou mais curingas, não é canastra. De ás a ás limpa, 500; em ouros, 1000.
- Bater vale 50, ou 100 se for **de vez**: sem ter baixado nada em vezes anteriores. Pode exigir canastra, ou canastra limpa ⚙.
- **Queda** ⚙: quando alguém bate, cada jogador que não baixou nada na rodada perde 125, em vez das cartas da mão. Completar o jogo do parceiro conta como baixar. O placar pode ficar negativo.
- **Emburricado** ⚙: a dupla que começa a rodada com metade dos pontos da partida só pode baixar se um dos dois sair, com 100 pontos em jogos na mesma vez. Se perceber que não vai chegar lá, pode levantar as cartas e tentar de outro jeito, sem custo. Se encerrar a vez sem os pontos, as cartas baixadas voltam para a mão e a saída da dupla sobe para 120, 150, 180... até o fim da rodada. Fora dessa saída, carta baixada não volta para a mão. Quem cai abaixo da metade deixa de estar emburricado na rodada seguinte.
- **Posso bater?**: em duplas, uma vez por turno, quem tem a vez pode perguntar ao parceiro, e o jogo espera a resposta. Com "sim", segue normalmente e bate se quiser e puder. Com "não", não pode bater nessa vez. Perguntar depois de baixar qualquer carta na vez vale como um "não", sem o parceiro responder: ele não pode decidir já sabendo a jogada. Perguntar não é obrigatório, mas é preciso fazê-lo antes de ficar com uma carta só: aí só resta bater.
- **Com uma carta na mão (de fino)**. O jogo avisa quando alguém termina a vez com uma carta. Nessa situação, pegar a única carta da pilha de descarte impede a batida na mesma vez.
- **Mãos de reserva (mortos)** ⚙. A mesa pode jogar com duas mãos de reserva de 11 cartas cada. Na primeira vez que um jogador ou sua dupla fica sem cartas, ele pega uma mão de reserva imediatamente se baixou todas as cartas, ou na vez seguinte se descartou a última.
- Pontos: ás 15; 2 e de 8 a rei 10; de 3 a 7, 5; coringa 20. As cartas da mão descontam.
- Se a pilha de compra acabar, uma mão de reserva entra no lugar. Sem reserva, a rodada termina sem batida e sem quedas.
- Vence quem passar do alvo (1200, 2000 ou 3000 ⚙) com mais pontos no fim de uma rodada; empate leva a outra.

### A mesa do buraco

Cada dupla, ou cada jogador em mesas de 2 e 3, tem uma cor, igual em todos os aparelhos. Deitado e no computador, os adversários ficam dos lados, e os seus jogos, no centro (com 2, um de cada lado). Em pé, eles ficam em cima, e você, embaixo.

- **Ver de perto**: tocar em um jogo abre as cartas dele, os pontos, quanto falta para a canastra e o que ainda entra, a qualquer momento. Na própria vez, com uma carta escolhida que entra ali, o toque junta a carta. Toque no contador **Descarte** para ver as cartas visíveis na pilha.
- No menu ☰, só para o próprio aparelho: jogos em **colunas ou linhas**, e **Destacar onde a carta escolhida entra**, que apaga os jogos em que ela não serve.

## Etapas

- [x] Regras, testes e mesa em um único aparelho
- [x] Animações completas: embaralhar, cortar, distribuir, jogar e recolher
- [x] Partida em LAN, com o PC como host provisório e reconexão
- [x] Site: um navegador hospeda a sala (falta testar em celulares e publicar)
- [ ] App Android como host (pausado; falta testar em um celular)
- [x] Hub: escolha de jogo e mesas de 2 a 4 jogadores
- [x] Segundo jogo: batidinha
- [x] Terceiro jogo: buraco, com as regras do grupo
- [ ] Bluetooth, se fizer falta
