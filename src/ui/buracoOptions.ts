import { readSaved, writeSaved } from '../net/storage';
import { chooseMeldStyle, currentMeldStyle, MELD_STYLES } from './buracoLayout';
import { checkField, optionsField } from './tableMenu';

/** Mostra as cartas recém-obtidas e os encaixes na mesa. Só vale neste aparelho. */
const FOCUS_KEY = 'buraco-focus';
const PREVIEW_KEY = 'buraco-meld-preview';
const COUNTING_KEY = 'buraco-counting-help';
const CANASTA_KEY = 'buraco-canasta-indicator';
const CANASTA_INDICATORS = [
  { id: 'border', label: 'Borda', about: 'Dourada para limpa, azul para suja' },
  { id: 'label', label: 'Texto', about: 'Mostra Limpa ou Suja junto ao jogo' },
  { id: 'none', label: 'Sem destaque', about: 'O tipo fica disponível ao abrir o jogo' },
] as const;
export type CanastaIndicator = (typeof CANASTA_INDICATORS)[number]['id'];

/** O que redesenhar quando uma opção muda. */
interface Redraw {
  layout(): void;
  refresh(): void;
  preview(): void;
}

/** As opções que só existem no buraco, guardadas em cada aparelho. */
export class BuracoOptions {
  meldStyle = currentMeldStyle();
  canastas: CanastaIndicator = CANASTA_INDICATORS.find(({ id }) => id === readSaved(CANASTA_KEY))?.id ?? 'border';
  /** Destaca encaixes e cartas recém-obtidas. */
  focus = readSaved(FOCUS_KEY) !== 'off';
  preview = readSaved(PREVIEW_KEY) !== 'off';
  /** Conta os pontos das batidas separadas. */
  counting = readSaved(COUNTING_KEY) !== 'off';

  /** Os campos do menu da mesa. */
  fields(redraw: Redraw): HTMLElement[] {
    const check = (label: string, key: string, option: 'focus' | 'preview' | 'counting', changed: () => void) => {
      const { field, input } = checkField(label, key, (on) => {
        this[option] = on;
        writeSaved(key, on ? 'on' : 'off');
        changed();
      });
      input.checked = this[option];
      return field;
    };
    return [
      optionsField('Jogos na mesa', 'meld-style', MELD_STYLES, this.meldStyle, (style) => {
        chooseMeldStyle(style);
        this.meldStyle = style;
        redraw.layout();
      }),
      optionsField('Indicação de canastras', 'canasta-indicator', CANASTA_INDICATORS, this.canastas, (indicator) => {
        this.canastas = indicator;
        writeSaved(CANASTA_KEY, indicator);
        redraw.layout();
      }),
      check('Destacar encaixes de cartas obtidas ou escolhidas', FOCUS_KEY, 'focus', redraw.refresh),
      check('Mostrar prévia do jogo em formação', PREVIEW_KEY, 'preview', redraw.preview),
      check('Mostrar pontos das batidas separadas quando emburricado', COUNTING_KEY, 'counting', redraw.refresh),
    ];
  }
}
