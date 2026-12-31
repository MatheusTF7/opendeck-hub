import '@fontsource-variable/bricolage-grotesque';
import './style.css';
import type { AnyMatch } from './core/match';
import { findGame } from './games';
import { AppHost, inApp } from './net/appHost';
import { HostClient, playerToken } from './net/client';
import { HOST_HASH, inviteIn, roomHash, type Invite } from './net/invite';
import { savedRoomMatch } from './net/localRoom';
import { socketPipe, type OpenPipe } from './net/pipe';
import { PLAY_PATH } from './net/protocol';
import { guestPipe, HAS_SIGNAL } from './net/rtc';
import { ownCode, WebHost } from './net/webHost';
import { cpuPage, gamePage, localPage, rulesPage } from './ui/gamePages';
import type { GameChoice } from './ui/choices';
import { showDraw } from './ui/drawNotice';
import { historyPage } from './ui/historyPage';
import { homePage } from './ui/home';
import { setUpInstall } from './ui/install';
import { joinPage } from './ui/joinPage';
import { Navigation, setHash, type Page, type Screen } from './ui/navigation';
import { NetworkGame } from './ui/network';
import { renderQrJoin } from './ui/qrJoin';
import { scenariosPage } from './ui/scenariosPage';
import { loadSession, localPort, type Session } from './ui/session';
import { confirmLoss } from './ui/shell';
import { tableOf } from './ui/tables';
import { youPage } from './ui/youPage';

const root = document.querySelector<HTMLElement>('#app')!;
/** Site publicado: as salas são hospedadas pelo navegador de um dos jogadores. */
const isSite = import.meta.env.MODE === 'web' || import.meta.env.MODE === 'pages';
/** Este aparelho pode hospedar a sala, em vez de só entrar na do PC. */
const canHost = inApp || isSite;
/** Sala do aparelho que serve esta página (PC ou app). Fica no QR code e sobrevive a recarregar. */
const NETWORK_HASH = '#rede';

const navigation = new Navigation(root, draw);
const goBack = () => navigation.back();
const goHome = () => navigation.home();

function draw(screen: Screen): Page {
  switch (screen.at) {
    case 'game':
      return gamePage(screen.game, {
        canHost,
        onBack: goBack,
        onRules: () => navigation.go({ at: 'rules', game: screen.game }),
        onLocal: () => navigation.go({ at: 'local', game: screen.game }),
        onCpu: () => navigation.go({ at: 'cpu', game: screen.game }),
        onRoom: createRoom,
      });
    case 'rules':
      return rulesPage(screen.game, goBack);
    case 'local':
      return localPage(screen.game, goBack, startLocal);
    case 'cpu':
      return cpuPage(screen.game, goBack, () => navigation.go({ at: 'rules', game: screen.game }), startLocal);
    case 'scenarios':
      return scenariosPage(goBack, startScenario);
    case 'history':
      return historyPage(goBack);
    case 'join':
      return joinPage({ hasCodes: HAS_SIGNAL, onBack: goBack, onInvite: accept });
    case 'you':
      return youPage(goBack);
    default:
      return home();
  }
}

function home(): Page {
  const local = loadSession();
  const room = canHost ? savedRoomMatch() : null;
  return homePage({
    unfinished: [
      ...(local ? [{
        match: local.match,
        where: local.humanSeat === undefined ? 'neste aparelho' : 'com a CPU',
        onResume: () => showTable(local),
      }] : []),
      ...(room ? [{ match: room, where: 'na sua sala', onResume: () => void openRoom() }] : []),
    ],
    canInstall: isSite,
    onGame: (game) => navigation.go({ at: 'game', game }),
    onScenarios: () => navigation.go({ at: 'scenarios' }),
    onHistory: () => navigation.go({ at: 'history' }),
    onYou: () => navigation.go({ at: 'you' }),
    // O app só hospeda; no PC há uma sala só, sem nada para ler ou digitar.
    ...(!inApp && { onJoin: isSite ? () => navigation.go({ at: 'join' }) : () => joinLanRoom() }),
  });
}

// ---- Em um aparelho só ----

async function startLocal(session: Session, choice: GameChoice): Promise<void> {
  const old = loadSession();
  if (old && !(await confirmReplace(old.match.gameId))) return;
  showTable(session, { choice });
}

function startScenario(match: AnyMatch): void {
  const names = Array.from({ length: match.seatCount }, (_, seat) => `Jogador ${seat + 1}`);
  showTable({ names, hideHands: false, match }, { temporary: true });
}

/** `choice` só vem em uma partida nova, para contar o que foi sorteado. */
function showTable(session: Session, { choice, temporary = false }: { choice?: GameChoice; temporary?: boolean } = {}): void {
  navigation.play(() => {
    table.close();
    return false;
  });
  const table = tableOf(session.match.gameId).open(
    root,
    localPort(session, () => {
      if (temporary) return goBack();
      table.close();
      goHome();
    }, { temporary }),
  );
  if (choice) showDraw(root, choice, session.names, session.match.viewFor(0));
}

const confirmReplace = (gameId: string) =>
  confirmLoss(
    'Começar outra partida?',
    `Há uma partida de ${findGame(gameId)!.name.toLowerCase()} em andamento. Ela será apagada.`,
    'Apagar e começar outra',
  );

// ---- Em rede ----

function playInRoom(options: Omit<ConstructorParameters<typeof NetworkGame>[1], 'onExit'>, hash?: string, onClose?: () => void): void {
  navigation.play(() => {
    if (game.back()) return true;
    onClose?.();
    return false;
  });
  if (hash !== undefined) setHash(hash);
  const game = new NetworkGame(root, {
    ...options,
    onExit() {
      onClose?.();
      goHome();
    },
  });
}

const joinRoom = (hash: string, pipe: OpenPipe, choice?: GameChoice) =>
  playInRoom(
    { connect: (handlers) => new HostClient(pipe, playerToken(), handlers), hosting: false, ...(choice && { choice }) },
    hash,
  );

const joinLanRoom = (choice?: GameChoice) => joinRoom(NETWORK_HASH, socketPipe(PLAY_PATH), choice);

async function createRoom(choice: GameChoice): Promise<void> {
  if (!canHost) return joinLanRoom(choice);
  const old = savedRoomMatch();
  if (old && !(await confirmReplace(old.gameId))) return;
  await openRoom(choice);
}

/** Com um jogo escolhido, começa uma sala nova; sem ele, reabre a última deste aparelho. */
const openRoom = (choice?: GameChoice) => (inApp ? openAppRoom(choice) : openWebRoom(choice));

function openWebRoom(choice?: GameChoice): void {
  let host: WebHost | undefined;
  playInRoom({
    // Só a primeira ligação começa do zero: as seguintes retomam a mesma sala.
    connect: (handlers) => (host = new WebHost(choice !== undefined && !host)).connect(handlers),
    invite: (log) => host!.invite(log),
    hosting: true,
    ...(choice && { choice }),
  });
}

async function openAppRoom(choice?: GameChoice): Promise<void> {
  const host = await AppHost.open(choice !== undefined);
  playInRoom(
    { connect: (handlers) => host.connect(handlers), hosting: true, ...(choice && { choice }) },
    undefined,
    () => host.close(),
  );
}

function accept(invite: Invite, releaseCamera?: () => void): void {
  if (invite.kind === 'offer') joinByQr(invite.offer, releaseCamera);
  else enterRoom(invite.code);
}

/** O link da sala é o mesmo para todos; no navegador que a criou, ele reabre a sala. */
function enterRoom(code: string): void {
  if (code === ownCode()) openWebRoom();
  else joinRoom(roomHash(code), guestPipe(code));
}

/** O convite só vale uma vez: sai do endereço assim que é usado. */
function joinByQr(offer: string, releaseCamera?: () => void): void {
  navigation.play(() => {
    waiting.close();
    return false;
  });
  const waiting = renderQrJoin(root, {
    offer,
    releaseCamera,
    onExit: goHome,
    onJoin(guest) {
      playInRoom(
        {
          connect: (handlers) => new HostClient(guest.pipe, playerToken(), handlers),
          hosting: false,
          joinedByQr: true,
        },
        '',
        () => guest.close(),
      );
    },
  });
}

if (isSite) setUpInstall();

const invite = isSite ? inviteIn(location.hash) : null;
if (invite?.kind === 'offer' || (invite && HAS_SIGNAL)) accept(invite);
else if (isSite && !HAS_SIGNAL && location.hash === HOST_HASH) openWebRoom();
else if (!canHost && location.hash === NETWORK_HASH) joinLanRoom();
else navigation.start();
