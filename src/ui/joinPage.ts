import { readInvite, type Invite } from '../net/invite';
import { CODE_LENGTH, CODE_PATTERN } from '../net/signalProtocol';
import { h } from './dom';
import type { Page } from './navigation';
import { QrCamera } from './qrCamera';
import { action, screen } from './shell';

interface JoinOptions {
  /** Há o serviço que apresenta os aparelhos: dá para entrar pelo código da sala. */
  hasCodes: boolean;
  onBack(): void;
  onInvite(invite: Invite, releaseCamera?: () => void): void;
}

const OTHER_QR = 'Este QR code não é de uma sala do OpenDeck.';
const NO_SERVICE = 'Aqui só dá para entrar pela ligação direta: peça ao anfitrião o QR code dela.';

/** Entrar em uma sala sem sair do jogo: lê o QR code do anfitrião ou recebe o código. */
export function joinPage({ hasCodes, onBack, onInvite }: JoinOptions): Page {
  const camera = new QrCamera({
    purpose: 'ela lê o QR code da sala',
    noCamera: hasCodes
      ? 'Este aparelho não tem câmera. Digite o código da sala.'
      : 'Este aparelho não tem câmera. Para entrar, use um celular.',
  });
  const frame = h('div', { className: 'viewfinder' }, camera.video, h('span', { className: 'aim' }));
  const status = h('p', { className: 'status', role: 'status' }, 'Abrindo a câmera…');
  const retry = action('Tentar de novo', () => void scan(), 'plain');
  const releaseCamera = () => camera.close();
  let preparingAnswer = false;

  const enter = (invite: Invite) => {
    if (invite.kind === 'offer') {
      // A captura fica ativa até o WebRTC terminar de coletar os endereços da resposta.
      preparingAnswer = true;
      onInvite(invite, releaseCamera);
    } else {
      releaseCamera();
      onInvite(invite);
    }
  };
  const scan = async () => {
    retry.hidden = true;
    frame.hidden = false;
    status.textContent = 'Abrindo a câmera…';
    try {
      await camera.open();
      status.textContent = 'Aponte para o QR code na tela de quem criou a sala.';
      let last = '';
      for (;;) {
        const text = await camera.read(last);
        if (text === null) return;
        last = text;
        const invite = readInvite(text);
        if (invite?.kind === 'offer' || (invite && hasCodes)) return enter(invite);
        status.textContent = invite ? NO_SERVICE : OTHER_QR;
      }
    } catch (error) {
      camera.stop();
      frame.hidden = true;
      retry.hidden = false;
      status.textContent = error instanceof Error ? error.message : String(error);
    }
  };

  const element = screen(
    'join',
    'Entrar em uma sala',
    onBack,
    status,
    frame,
    retry,
    ...(hasCodes ? [codeForm((code) => enter({ kind: 'room', code }))] : []),
  );
  void scan();
  return {
    element,
    close: () => {
      if (!preparingAnswer) releaseCamera();
    },
  };
}

function codeForm(onCode: (code: string) => void): HTMLElement {
  const input = h('input', {
    type: 'text', name: 'code', maxLength: CODE_LENGTH, autocomplete: 'off', autocapitalize: 'characters', spellcheck: false,
  });
  const submit = h('button', { className: 'action main', type: 'submit', disabled: true }, 'Entrar');
  const problem = h('p', { className: 'status', role: 'status' });
  input.oninput = () => {
    input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const complete = input.value.length === CODE_LENGTH;
    submit.disabled = !CODE_PATTERN.test(input.value);
    problem.textContent = complete && submit.disabled ? 'O código não usa 0, 1, I, L nem O. Confira com quem criou a sala.' : '';
  };
  const form = h(
    'form',
    { className: 'code' },
    h('label', {}, 'Ou digite o código da sala', input),
    problem,
    submit,
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (CODE_PATTERN.test(input.value)) onCode(input.value);
  });
  return form;
}
