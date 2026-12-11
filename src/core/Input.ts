// Keyboard state by physical key (e.code), so WASD works on any layout.
// Keys that scroll the page (arrows, space, Tab, Enter) are swallowed so the itch.io iframe never scrolls.
const SWALLOW = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab', 'Enter', 'PageUp', 'PageDown', 'Home', 'End']);

export class Input {
  private held = new Set<string>();
  private pressed = new Set<string>();
  anyKey = false;

  constructor() {
    window.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement | null;
      const onSlider = t instanceof HTMLInputElement && t.type === 'range' && e.code.startsWith('Arrow');
      if (SWALLOW.has(e.code) && !onSlider) e.preventDefault();
      if (!e.repeat) { this.pressed.add(e.code); this.anyKey = true; }
      this.held.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.held.clear());
    // Clicking the game (e.g. inside the itch.io iframe) must give it keyboard focus.
    window.addEventListener('pointerdown', () => { window.focus(); this.anyKey = true; });
  }

  down(code: string) { return this.held.has(code); }
  hit(code: string) { return this.pressed.has(code); }
  hitAny(...codes: string[]) { return codes.some((c) => this.pressed.has(c)); }
  consume(code: string) { this.pressed.delete(code); }

  axis(up: string, down: string, left: string, right: string) {
    const x = (this.down(right) ? 1 : 0) - (this.down(left) ? 1 : 0);
    const z = (this.down(down) ? 1 : 0) - (this.down(up) ? 1 : 0);
    const len = Math.hypot(x, z) || 1;
    return { x: x / len, z: z / len };
  }

  endFrame() { this.pressed.clear(); this.anyKey = false; }
}
