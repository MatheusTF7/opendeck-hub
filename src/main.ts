import './style.css';
import { renderHome } from './ui/home';
import type { Session } from './ui/session';
import { TresseteTable } from './ui/tresseteTable';

const root = document.querySelector<HTMLElement>('#app')!;

function showHome(): void {
  renderHome(root, showTable);
}

function showTable(session: Session): void {
  new TresseteTable(root, session, showHome);
}

showHome();
