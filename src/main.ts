import './style.css';
import { AppHost, canHost } from './net/appHost';
import { HostClient, playerToken } from './net/client';
import { renderHome } from './ui/home';
import { NetworkGame } from './ui/network';
import { localPort, type Session } from './ui/session';
import { TresseteTable } from './ui/tresseteTable';

const root = document.querySelector<HTMLElement>('#app')!;
/** Está no QR code, e mantém o jogador na sala se a página recarregar. */
const NETWORK_HASH = '#rede';

function showHome(): void {
  history.replaceState(null, '', location.pathname + location.search);
  renderHome(root, { onLocal: showTable, onNetwork: canHost ? openRoom : joinRoom, canHost });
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

function joinRoom(): void {
  history.replaceState(null, '', NETWORK_HASH);
  new NetworkGame(root, {
    connect: (handlers) => new HostClient(playerToken(), handlers),
    hosting: false,
    onExit: showHome,
  });
}

async function openRoom(): Promise<void> {
  const host = await AppHost.open();
  new NetworkGame(root, {
    connect: (handlers) => host.connect(handlers),
    hosting: true,
    onExit() {
      host.close();
      showHome();
    },
  });
}

if (!canHost && location.hash === NETWORK_HASH) joinRoom();
else showHome();
