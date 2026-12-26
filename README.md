# OpenDeck Hub

Hub de jogos de baralho para 2 a 4 pessoas, direto no navegador. Primeiro jogo: **tressete** (4 jogadores, em duplas).

```
npm install
npm run dev       # desenvolvimento
npm run dev:lan   # desenvolvimento, acessível por outros aparelhos na mesma rede
npm run host      # hospeda partidas em rede (porta 5180)
npm test
npm run android   # gera o APK de teste do app Android
npm run build
```

## Organização

- `src/core`: cartas, embaralhamento, vazas e `Match`, a partida autoritativa. Não conhece tela nem rede.
- `src/games`: um módulo por jogo, implementando `GameModule`.
- `src/ui`: `CardScene` move e vira cartas, e `deck.ts` posiciona o monte (embaralhar, cortar), para qualquer jogo; `TresseteTable` é a mesa do tressete.
- `src/net`: `Room` é a sala (lugares, partida, reconexão) e roda só no host, sem depender de Node; `HostClient` é a conexão de cada jogador.
- `server`: liga a sala a um WebSocket no PC, para desenvolvimento ou para jogar sem o app.
- `android`: app que hospeda a sala. A `Room` roda na página do app (`src/net/appHost.ts`); o plugin nativo `LanHost` só cuida da rede, com um servidor HTTP e WebSocket próprio (`LocalServer.java`).
- `src/assets`: artes das cartas em SVG (`<número>-<naipe>.svg`; 1 = ás, 11 = valete, 12 = dama, 13 = rei).

A cena recebe a posição final de cada carta e anima a diferença. Cada carta mantém o mesmo elemento a partida toda: `Placement.from` diz qual carta vira qual (do monte para a mão, da mesa para as vazas).

Cada lugar recebe só a própria visão da partida (`viewFor` e `eventFor`), então as cartas dos outros nunca saem do host.

## App Android

O app é só para quem hospeda; os outros entram pelo navegador, com o QR code.

- `npm run android` gera `android/app/build/outputs/apk/debug/app-debug.apk`. Precisa do Android SDK e do JDK 21.
- Com o celular ligado por USB e a depuração ativada, `adb install -r` instala esse arquivo.
- Enquanto a sala está aberta, um serviço com notificação mantém o app ativo com outro app na frente. Fechar o app nos recentes fecha a sala; a partida fica salva.
- `targetSdkVersion` está em 36. Ao subir para 37, o Android passa a exigir a permissão de rede local (`ACCESS_LOCAL_NETWORK`), que o app ainda não pede.

## Jogar em rede pelo PC

1. No PC, `npm run host`, abra `http://localhost:5180` e toque em **Jogar em rede**.
2. Os outros, no mesmo Wi-Fi, apontam a câmera para o QR code da sala.
3. Cada um escolhe um lugar; com os quatro sentados, qualquer um começa.

- Quem cai volta para o mesmo lugar, com a mesma mão. Se não puder voltar, outro aparelho pode assumir o lugar.
- A partida fica salva no PC (na pasta temporária do sistema) e continua se o host reiniciar.
- A conexão não é criptografada: use em uma rede de confiança.
- Para testar com várias abas no mesmo navegador, dê um perfil a cada uma: `http://localhost:5180/?perfil=2#rede`.

## Regras do tressete

- Ordem: 3, 2, A, K, J, Q, 7, 6, 5, 4 (o valete vence a dama). Sem trunfo.
- Sentido anti-horário. É obrigatório seguir o naipe puxado, se tiver.
- Ás vale 1 ponto; 3, 2, K, J e Q valem 1/3; a última vaza vale 1. Terços que sobram não contam: são 11 pontos por mão.
- Vence quem chegar primeiro a 21 no fim de uma mão. Se as duas duplas chegarem, vence a maior; empate leva a outra mão.

Ordem, sentido, alvo e distribuição ficam em `defaultConfig` (`src/games/tressete/rules.ts`).

## Etapas

- [x] Regras, testes e mesa em um único aparelho
- [x] Animações completas: embaralhar, cortar, distribuir, jogar e recolher
- [x] Partida em LAN, com o PC como host provisório e reconexão
- [ ] App Android como host (falta testar em um celular)
- [ ] Segundo jogo
- [ ] Bluetooth, se fizer falta
