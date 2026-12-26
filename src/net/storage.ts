/** `perfil` na URL separa jogadores no mesmo navegador, para testar com várias abas. */
const profile = new URLSearchParams(location.search).get('perfil') ?? '';
const fullKey = (key: string) => `opendeck:${key}:${profile}`;

export function readSaved(key: string): string | null {
  try {
    return localStorage.getItem(fullKey(key));
  } catch {
    return null;
  }
}

export function writeSaved(key: string, value: string): void {
  try {
    localStorage.setItem(fullKey(key), value);
  } catch {
    // Sem armazenamento, nada volta sozinho depois de recarregar a página.
  }
}
