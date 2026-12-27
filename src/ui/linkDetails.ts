import type { LinkLog } from '../net/linkLog';
import { h } from './dom';
import { action } from './shell';

/** Detalhes técnicos da ligação, fechados até alguém precisar: no celular não há console. */
export function linkDetails(role: string): { element: HTMLElement; add(log: LinkLog): void } {
  const logs: LinkLog[] = [];
  const output = h('pre');
  const header = `${role}\n${navigator.userAgent}`;
  const report = () =>
    [header, ...logs.map((log, index) => [`— tentativa ${index + 1}`, ...log.lines].join('\n'))].join('\n');
  const draw = () => {
    output.textContent = report();
  };
  const copy = action('Copiar detalhes', () => void copyReport(), 'plain');
  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(report());
      copy.textContent = 'Copiado';
    } catch {
      // Sem permissão para copiar: deixa o texto selecionado.
      getSelection()?.selectAllChildren(output);
      copy.textContent = 'Selecionado: copie pelo menu do celular';
    }
  };
  const element = h(
    'details',
    { className: 'link-details' },
    h('summary', {}, 'Detalhes da ligação'),
    h('small', {}, 'Inclui os endereços dos aparelhos na rede.'),
    output,
    copy,
  );
  draw();
  return {
    element,
    add(log) {
      logs.push(log);
      log.onChange = draw;
      draw();
    },
  };
}
