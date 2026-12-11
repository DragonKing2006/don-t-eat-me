import './ui/style.css';
import { Game } from './core/Game';

// DUNGEON BREAK — One Potato. One Chance. One Escape.
const game = new Game(document.getElementById('game')!);
game.start().catch((e) => {
  console.error(e);
  const t = document.getElementById('load-text');
  if (t) t.textContent = 'Something went wrong while loading. Please reload the page.';
});

// Dev builds only: lets the play-test inspect state from the console. Removed from production builds.
if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = game;
