# OpenDeck Hub

Hub de jogos de baralho para 2 a 4 pessoas, direto no navegador. Primeiro jogo: **tressete** (4 jogadores, em duplas).

```
npm install
npm run dev       # desenvolvimento
npm run dev:lan   # também acessível por outros aparelhos na mesma rede
npm test
npm run build
```

## Organização

- `src/core`: cartas, embaralhamento, vazas e `Match`, a partida autoritativa. Não conhece tela nem rede.
- `src/games`: um módulo por jogo, implementando `GameModule`.
- `src/ui`: `CardScene` move e vira cartas, e `deck.ts` posiciona o monte (embaralhar, cortar), para qualquer jogo; `TresseteTable` é a mesa do tressete.
- `src/assets`: artes das cartas em SVG (`<número>-<naipe>.svg`; 1 = ás, 11 = valete, 12 = dama, 13 = rei).

A cena recebe a posição final de cada carta e anima a diferença. Cada carta mantém o mesmo elemento a partida toda: `Placement.from` diz qual carta vira qual (do monte para a mão, da mesa para as vazas).

Cada lugar recebe só a própria visão da partida (`viewFor` e `eventFor`), então as cartas dos outros nunca saem do host.

## Regras do tressete

- Ordem: 3, 2, A, K, J, Q, 7, 6, 5, 4 (o valete vence a dama). Sem trunfo.
- Sentido anti-horário. É obrigatório seguir o naipe puxado, se tiver.
- Ás vale 1 ponto; 3, 2, K, J e Q valem 1/3; a última vaza vale 1. Terços que sobram não contam: são 11 pontos por mão.
- Vence quem chegar primeiro a 21 no fim de uma mão. Se as duas duplas chegarem, vence a maior; empate leva a outra mão.

Ordem, sentido, alvo e distribuição ficam em `defaultConfig` (`src/games/tressete/rules.ts`).

## Etapas

- [x] Regras, testes e mesa em um único aparelho
- [x] Animações completas: embaralhar, cortar, distribuir, jogar e recolher
- [ ] Partida em LAN, com o PC como host provisório e reconexão
- [ ] App Android como host
- [ ] Segundo jogo
- [ ] Bluetooth, se fizer falta
