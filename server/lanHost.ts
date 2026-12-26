import { createSocket } from 'node:dgram';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { WebSocketServer } from 'ws';
import { PLAY_PATH } from '../src/net/protocol';
import { Room, type Connection } from '../src/net/room';

/**
 * Host provisório: o PC serve o jogo e a sala na mesma porta.
 * No app Android, a mesma `Room` roda dentro do app.
 */
export function lanHost(): Plugin {
  return {
    name: 'opendeck-lan-host',
    configureServer: ({ httpServer, config }) =>
      attach(httpServer as Server | null, config.server.host),
    configurePreviewServer: ({ httpServer, config }) =>
      attach(httpServer as Server, config.preview.host),
  };
}

// Fora da pasta do projeto: o arquivo tem as mãos de todos, e o Vite serve o que está no projeto.
const SAVE_FILE = join(tmpdir(), 'opendeck-hub-room.json');

function attach(server: Server | null, host: string | boolean | undefined): void {
  if (!server) return; // Vitest cria um Vite sem servidor.
  const isPublic = host === true || host === '0.0.0.0' || host === '::';

  let routed: string | null = null;
  void routedAddress().then((address) => (routed = address));

  const room = new Room({
    saved: readSaved(),
    onSave: (saved) => {
      // Grava ao lado e troca, para uma queda no meio não corromper a partida.
      writeFileSync(`${SAVE_FILE}.tmp`, saved, { mode: 0o600 });
      renameSync(`${SAVE_FILE}.tmp`, SAVE_FILE);
    },
    joinUrls: () => {
      const address = server.address() as AddressInfo | null;
      if (!isPublic || !address) return [];
      return lanAddresses(routed).map((ip) => `http://${ip}:${address.port}/#rede`);
    },
  });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== PLAY_PATH) return; // O próprio Vite usa outros WebSockets.
    // Sem isto, qualquer site aberto no navegador poderia entrar na sala. Exigir IP ou
    // localhost barra também um domínio que aponte para este PC (DNS rebinding).
    const { host: target = '', origin } = request.headers;
    const direct = /^(localhost|[\d.]+|\[[\da-f:]+\])(:\d+)?$/i.test(target);
    if (!direct || origin !== `http://${target}`) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(request, socket, head, (ws) => {
      const connection: Connection = {
        send: (message) => ws.send(JSON.stringify(message)),
        close: () => ws.close(),
      };
      // Neste host, o anfitrião é quem joga no próprio PC.
      room.connect(connection, isLoopback(request.socket.remoteAddress));
      ws.on('message', (data) => room.receive(connection, data.toString()));
      ws.on('close', () => room.disconnect(connection));
      ws.on('error', () => ws.terminate());
    });
  });

  const timer = setInterval(() => room.dropSilent(), 2_000);
  server.on('close', () => clearInterval(timer));
}

const isLoopback = (address = '') => /^(::1|(::ffff:)?127\.[\d.]+)$/.test(address);

function readSaved(): string | null {
  try {
    return readFileSync(SAVE_FILE, 'utf8');
  } catch {
    return null;
  }
}

/**
 * O IP que o sistema usa para sair para a rede: em geral, o do Wi-Fi.
 * Conectar um socket UDP só consulta a tabela de rotas; nada é enviado.
 */
function routedAddress(): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    const finish = (address: string | null) => {
      socket.close();
      resolve(address);
    };
    socket.once('error', () => finish(null));
    // 192.0.2.1 é reservado para documentação: não existe na internet.
    socket.connect(9, '192.0.2.1', () => finish(socket.address().address));
  });
}

/** IPs deste PC, começando pelo mais provável de os celulares alcançarem. */
function lanAddresses(routed: string | null): string[] {
  const rank = (address: string) =>
    address === routed ? 0 : /^(192\.168|10)\./.test(address) ? 1 : 2;
  return Object.values(networkInterfaces())
    .flatMap((list = []) => list)
    .filter((item) => item.family === 'IPv4' && !item.internal)
    .map((item) => item.address)
    .filter((address) => !address.startsWith('169.254.'))
    .sort((a, b) => rank(a) - rank(b));
}
