import { expect, test } from 'vitest';
import { addressesIn, explainFailure, LinkLog } from './linkLog';

test('lista os endereços do SDP, com IP ou nome oculto', () => {
  const sdp = [
    'a=candidate:1 1 udp 2122260223 192.168.0.15 443 typ host',
    'a=candidate:2 1 udp 2122260223 abc.local 5000 typ host',
    'a=candidate:3 1 tcp 1518280447 192.168.0.15 9 typ host',
  ].join('\r\n');
  expect(addressesIn(sdp)).toEqual(['192.168.0.15:443', 'abc.local:5000']);
});

test('só fala em redes diferentes quando os dois lados mostram o IP e nenhum coincide', () => {
  expect(explainFailure(['192.168.0.2:1'], ['10.20.30.4:2'])).toContain('redes diferentes (192.168.0 e 10.20.30)');
  expect(explainFailure(['192.168.0.2:1', '2001:db8::1:5'], ['10.20.30.4:2'])).toContain('diferentes');
  expect(explainFailure(['192.168.0.2:1', '10.1.1.1:1'], ['192.168.0.9:2'])).not.toContain('diferentes');
  expect(explainFailure(['192.168.0.2:1'], ['abc.local:2'])).not.toContain('diferentes');
});

test('distingue testes sem resposta de um canal que não abriu apesar de haver tráfego', async () => {
  const log = new LinkLog();
  const pair = {
    type: 'candidate-pair', state: 'in-progress', requestsSent: 121, responsesReceived: 0, requestsReceived: 0,
  };
  const peer = { getStats: async () => new Map([['pair', pair]]) } as unknown as RTCPeerConnection;
  const host = ['192.168.3.138:51450', '169.254.255.1:44987'];
  const guest = ['192.168.3.50:52199'];

  expect(explainFailure(host, guest, await log.addChecks(peer))).toContain('testes de rede ficaram sem resposta');
  pair.requestsReceived = 1;
  expect(explainFailure(host, guest, await log.addChecks(peer))).toContain('Os aparelhos trocaram dados de teste');
});
