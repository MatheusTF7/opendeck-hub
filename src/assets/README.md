# Artes das cartas

| Pasta | Origem | Licença |
|---|---|---|
| `classic-color`, `classic-ghost` | Adrian Kennard (RevK), <https://www.me.uk/cards/> | CC0 (domínio público), segundo a página |
| `backs/back-*-min`, `backs/joker-*` | Mesmo gerador dos clássicos | CC0 |
| `backs/back-*-large` | Os `-min` com a estampa ampliada e outra cor, feitos para este projeto | CC0 |
| `backs/back-neutral-*` | Versos do Mini, feitos para este projeto | — |
| `modern-custom`, `backs/back-*-custom`, `backs/back-red`, `backs/back-blue`, `backs/empty-card` | Não identificada | Não confirmada |

**Artes sem origem identificada:** foram obtidas antes de 2024 em uma plataforma de recursos gratuitos que, pelo que lembramos, permitia distribuir e alterar. O autor e os termos exatos se perderam. Se você é o autor, abra uma issue: damos o crédito ou retiramos os arquivos.

Para retirá-las, apague os arquivos e as entradas delas em `decks` e `backs`, em `src/ui/cardArt.ts`. Elas não são o padrão do jogo.

## Incluir um baralho

1. Crie uma pasta com 52 SVGs na proporção 5:7, chamados `<naipe>-<número>.svg`: `spades`, `hearts`, `clubs` ou `diamonds`; 1 = ás, 11 = dama, 12 = valete, 13 = rei.
2. Inclua a pasta no `import.meta.glob` e em `decks`, em `src/ui/cardArt.ts`.
3. Registre a origem e a licença na tabela acima.

O jogo mostra só o miolo da arte (14% a 86% da largura) e desenha o próprio índice no canto. Os arquivos `-plain` não são usados.

## Referência para o futuro

- <https://cardmeister.github.io/>: 52 cartas geradas no navegador, a partir das artes CC0 de Adrian Kennard. O [repositório](https://github.com/cardmeister/cardmeister.github.io) se declara Unlicense, mas diz que o código que gera os SVGs é fechado por enquanto. Conferir os termos das imagens antes de baixar.
