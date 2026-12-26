/** Mantém a tela acesa durante a partida. Só funciona em HTTPS; sem suporte, não faz nada. */
export function keepScreenOn(): () => void {
  let lock: WakeLockSentinel | null = null;
  let active = true;
  const request = async () => {
    if (!active || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
    try {
      lock = await navigator.wakeLock.request('screen');
      if (!active) void lock.release();
    } catch {
      // Bateria fraca ou bloqueio do sistema: a tela apaga como de costume.
    }
  };
  // O sistema solta a trava sempre que a página sai da tela.
  document.addEventListener('visibilitychange', request);
  void request();
  return () => {
    active = false;
    document.removeEventListener('visibilitychange', request);
    void lock?.release();
  };
}
