import './style.css';
import { renderHome } from './ui/home';
import { NetworkGame } from './ui/network';
import { localPort, type Session } from './ui/session';
import { TresseteTable } from './ui/tresseteTable';

const root = document.querySelector<HTMLElement>('#app')!;
/** Está no QR code, e mantém o jogador na sala se a página recarregar. */
const NETWORK_HASH = '#rede';

function showHome(): void {
  history.replaceState(null, '', location.pathname + location.search);
  renderHome(root, { onLocal: showTable, onNetwork: showNetwork });
}

function showTable(session: Session): void {
  const table = new TresseteTable(
    root,
    localPort(session, () => {
      table.close();
      showHome();
    }),
  );
}

function showNetwork(): void {
  history.replaceState(null, '', NETWORK_HASH);
  new NetworkGame(root, showHome);
}

if (location.hash === NETWORK_HASH) showNetwork();
else showHome();
