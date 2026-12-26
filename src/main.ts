import './style.css';
import { AppHost, inApp } from './net/appHost';
import { HostClient, playerToken } from './net/client';
import { socketPipe, type OpenPipe } from './net/pipe';
import { PLAY_PATH } from './net/protocol';
import { invitedBy } from './net/qrLink';
import { guestPipe, HAS_SIGNAL } from './net/rtc';
import { CODE_PATTERN } from './net/signalProtocol';
import { HOST_HASH, ownCode, roomHash, WebHost } from './net/webHost';
import { renderHome } from './ui/home';
import { NetworkGame } from './ui/network';
import { renderQrJoin } from './ui/qrJoin';
import { localPort, type Session } from './ui/session';
import { tableOf } from './ui/tables';

const root = document.querySelector<HTMLElement>('#app')!;
/** Site publicado: as salas são hospedadas pelo navegador de um dos jogadores. */
const isSite = import.meta.env.MODE === 'web' || import.meta.env.MODE === 'pages';
/** Sala do aparelho que serve esta página (PC ou app). Fica no QR code e sobrevive a recarregar. */
const NETWORK_HASH = '#rede';
const clearHash = () => history.replaceState(null, '', location.pathname + location.search);

function showHome(): void {
  clearHash();
  renderHome(root, {
    onLocal: showTable,
    onNetwork: inApp ? openAppRoom : isSite ? openWebRoom : joinLanRoom,
    canHost: inApp || isSite,
    ...(isSite && HAS_SIGNAL && { onCode: enterRoom }),
  });
}

function showTable(session: Session): void {
  const table = tableOf(session.match.gameId).open(
    root,
    localPort(session, () => {
      table.close();
      showHome();
    }),
  );
}

function joinRoom(hash: string, pipe: OpenPipe): void {
  history.replaceState(null, '', hash);
  new NetworkGame(root, {
    connect: (handlers) => new HostClient(pipe, playerToken(), handlers),
    hosting: false,
    onExit: showHome,
  });
}

const joinLanRoom = () => joinRoom(NETWORK_HASH, socketPipe(PLAY_PATH));

/** O link da sala é o mesmo para todos; no navegador que a criou, ele reabre a sala. */
function enterRoom(code: string): void {
  if (code === ownCode()) openWebRoom();
  else joinRoom(roomHash(code), guestPipe(code));
}

/** O convite só vale uma vez: sai do endereço assim que é usado. */
function joinByQr(offer: string): void {
  renderQrJoin(root, {
    offer,
    onExit: showHome,
    onJoin(guest) {
      clearHash();
      new NetworkGame(root, {
        connect: (handlers) => new HostClient(guest.pipe, playerToken(), handlers),
        hosting: false,
        joinedByQr: true,
        onExit() {
          guest.close();
          showHome();
        },
      });
    },
  });
}

function openWebRoom(): void {
  let host: WebHost;
  new NetworkGame(root, {
    connect: (handlers) => (host = new WebHost()).connect(handlers),
    invite: () => host.invite(),
    hosting: true,
    onExit: showHome,
  });
}

async function openAppRoom(): Promise<void> {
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

// Só dispara quando a pessoa abre outro link nesta aba: as trocas do jogo usam replaceState.
window.addEventListener('hashchange', () => location.reload());

const offer = invitedBy(location.hash);
const invited = location.hash.replace(roomHash(''), '').toUpperCase();
if (isSite && offer !== null) joinByQr(offer);
else if (isSite && !HAS_SIGNAL && location.hash === HOST_HASH) openWebRoom();
else if (isSite && HAS_SIGNAL && CODE_PATTERN.test(invited)) enterRoom(invited);
else if (!isSite && !inApp && location.hash === NETWORK_HASH) joinLanRoom();
else showHome();
