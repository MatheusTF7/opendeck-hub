interface ImportMetaEnv {
  /** Ex.: https://opendeck-hub.usuario.workers.dev. Sem isto, o serviço fica no endereço do site (modo `web`) ou não existe (modo `pages`). */
  readonly VITE_SIGNAL_URL?: string;
}
