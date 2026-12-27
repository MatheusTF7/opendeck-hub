type CheckResult = 'no-response' | 'reached-peer' | 'unknown';

/** O que aconteceu em uma ligação por QR code, para quem joga poder ver (e copiar) quando ela falha. */
export class LinkLog {
  readonly lines: string[] = [];
  onChange: (() => void) | null = null;
  private readonly start = Date.now();

  add(text: string): void {
    this.lines.push(`${((Date.now() - this.start) / 1000).toFixed(1)}s ${text}`);
    this.onChange?.();
  }

  watch(peer: RTCPeerConnection): void {
    peer.addEventListener('iceconnectionstatechange', () => {
      this.add(`rede: ${peer.iceConnectionState}`);
      if (peer.iceConnectionState === 'failed') void this.addChecks(peer);
    });
    peer.addEventListener('connectionstatechange', () => this.add(`ligação: ${peer.connectionState}`));
    peer.addEventListener('icecandidateerror', ({ errorCode, errorText }) =>
      this.add(`erro de endereço: ${errorCode} ${errorText}`),
    );
  }

  /** Quantos testes foram e voltaram em cada caminho: mostra se algo do outro aparelho chega aqui. */
  async addChecks(peer: RTCPeerConnection): Promise<CheckResult> {
    try {
      const stats = await peer.getStats();
      let found = false;
      let sent = false;
      let reached = false;
      let hasResponseCounts = true;
      for (const pair of stats.values()) {
        if (pair.type !== 'candidate-pair') continue;
        found = true;
        sent ||= pair.requestsSent > 0;
        reached ||= pair.state === 'succeeded' || pair.responsesReceived > 0 || pair.requestsReceived > 0;
        hasResponseCounts &&= typeof pair.responsesReceived === 'number' && typeof pair.requestsReceived === 'number';
        const end = (id: string) => {
          const { address, port } = stats.get(id) ?? {};
          return `${address || 'oculto'}:${port ?? '?'}`;
        };
        this.add(
          `${end(pair.localCandidateId)} → ${end(pair.remoteCandidateId)} ${pair.state}, ` +
            `enviados ${pair.requestsSent ?? '?'}, respondidos ${pair.responsesReceived ?? '?'}, ` +
            `recebidos ${pair.requestsReceived ?? '?'}`,
        );
      }
      if (!found) this.add('nenhum caminho testado');
      if (reached) return 'reached-peer';
      if (sent && hasResponseCounts) return 'no-response';
    } catch (error) {
      this.add(`sem estatísticas: ${String(error)}`);
    }
    return 'unknown';
  }
}

/** Endereços na forma `ip:porta` ou `nome.local:porta`. */
export const addressesIn = (sdp: string): string[] =>
  [...sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gim)].map(([, host, port]) => `${host}:${port}`);

/**
 * Pista para quem joga. Compara só o começo dos IPs, e apenas quando os dois lados os mostram:
 * é um palpite, porque há redes maiores que isso.
 */
export function explainFailure(mine: string[], theirs: string[], checks: CheckResult = 'unknown'): string {
  if (checks === 'reached-peer') {
    return 'Os aparelhos trocaram dados de teste. O canal do jogo não abriu. Mantenham o jogo aberto e leiam um novo QR code.';
  }
  const networks = (addresses: string[]) => {
    // IPv6 não vai no QR code, então não conta como caminho nem como endereço oculto.
    const usable = addresses.filter((address) => address.split(':').length === 2);
    const ips = usable.map((address) => /^(\d+\.\d+\.\d+)\.\d+:/.exec(address)?.[1]);
    return ips.includes(undefined) ? [] : [...new Set(ips as string[])];
  };
  const here = networks(mine);
  const there = networks(theirs);
  if (here.length > 0 && there.length > 0 && !here.some((network) => there.includes(network))) {
    return (
      `Os aparelhos parecem estar em redes diferentes (${here.join(', ')} e ${there.join(', ')}). ` +
      'Liguem os dois no mesmo Wi-Fi e leiam o novo QR code.'
    );
  }
  if (checks === 'no-response') {
    return (
      'Os QR codes foram lidos. Os testes de rede ficaram sem resposta. ' +
      'Desliguem a VPN, se estiver ativa, e tentem os dois em outro Wi-Fi. ' +
      'Alguns roteadores isolam os aparelhos mesmo quando estão na mesma rede.'
    );
  }
  return (
    'Um aparelho não alcançou o outro. Confira se estão no mesmo Wi-Fi, sem VPN; ' +
    'redes de visitantes costumam bloquear a ligação. Depois, leiam o novo QR code.'
  );
}
