import { Q, LEVELS } from '../graphics/QualityManager';
import type { AudioManager } from '../audio/AudioManager';
import type { SettingsManager } from '../core/Settings';
import { POTATO_LOOK, type PotatoState } from '../config/palette';
import { symbolTexture, type Sym } from '../levels/Kit';
import type { ServerMsg, Score, Role } from '../shared/rules.ts';
import { SLOT_COLOR } from '../shared/rules.ts';

// All HTML menus and the HUD. Gameplay code only calls the small methods below;
// menu buttons report what was clicked through onAction.
export type ScreenId = 'loading' | 'splash' | 'menu' | 'multi' | 'online' | 'lobby' | 'horror' | 'howto' | 'settings' | 'credits' | 'pause' | 'result' | null;
export type ToastKind = 'good' | 'bad' | 'hint' | 'magic';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
const mmss = (s: number) => { const t = Math.max(0, Math.ceil(s)); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };

// On/off settings: the button's data-act and its id (set-<name>) both use the setting's own name.
const TOGGLES = ['shake', 'adaptive', 'reducedMotion', 'reducedFlash', 'stats'] as const;

// Full address on purpose: a relative url() in a CSS variable resolves against the stylesheet, which the build moves to assets/.
const cssUrl = (f: string) => `url("${new URL(`assets/ui/${f}.png`, document.baseURI).href}")`;

export class UI {
  screen: ScreenId = null;
  onAction: (act: string) => void = () => {};
  private sel = 0;
  private openingDone: (() => void) | null = null;
  private confirmCb: { yes: () => void; no: () => void } | null = null;
  private riddleTimer = 0;
  private gaugeA = 0; private gaugeB = 1;

  constructor(private audio: AudioManager, private settings: SettingsManager) {
    // Kenney Fantasy UI Borders and Game Icons (CC0). URLs are set here, relative to the page, so the
    // build works from any folder (itch.io serves the game from a sub-path).
    const root = document.documentElement.style;
    for (const b of ['gold', 'stone', 'cyan', 'ember']) root.setProperty(`--b-${b}`, cssUrl(`border_${b}`));
    document.querySelectorAll<HTMLElement>('[data-ic]').forEach((el) => this.icon(el, el.dataset.ic!));
    // Buttons with data-act report to the game.
    document.querySelectorAll<HTMLElement>('[data-act]').forEach((b) => {
      b.addEventListener('click', () => { this.click(b); });
      b.addEventListener('mouseenter', () => { this.focusEl(b); });
    });
    // Volume sliders.
    document.querySelectorAll<HTMLInputElement>('input[data-set]').forEach((r) => {
      const key = r.dataset.set as 'master' | 'music' | 'sfx' | 'ambience';
      r.value = String(settings.data[key]);
      r.addEventListener('input', () => settings.set(key, Number(r.value)));
      r.addEventListener('change', () => this.audio.play('tick'));
      r.addEventListener('mouseenter', () => this.focusEl(r));
    });
    this.syncToggles();
    document.querySelectorAll<HTMLButtonElement>('#confirm [data-c]').forEach((b) =>
      b.addEventListener('click', () => (b.dataset.c === 'yes' ? this.confirmCb?.yes() : this.confirmCb?.no())));
    window.addEventListener('keydown', (e) => this.menuKey(e));
  }

  private icon(el: HTMLElement, name: string) { el.style.setProperty('--ic', cssUrl(`icons/${name}`)); }

  // ---------- Screens ----------
  show(id: ScreenId) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('on'));
    this.screen = id;
    if (!id) return;
    $(`s-${id}`).classList.add('on');
    if (id === 'menu') { const b = this.settings.bestTime; $('menu-best').textContent = b !== null ? `BEST ESCAPE: ${mmss(b)}  ·  ESCAPES: ${this.settings.escapes}` : 'NO POTATO HAS ESCAPED... YET'; }
    if (id === 'settings') this.syncToggles();
    this.sel = 0;
    this.highlight();
  }

  setLoad(k: number, text?: string) { $('load-fill').style.width = `${Math.round(k * 100)}%`; if (text) $('load-text').textContent = text; }

  fade(on: boolean) { $('fade').classList.toggle('on', on); }

  syncToggles() {
    const d = this.settings.data;
    $('set-quality').textContent = d.quality === 'auto' ? `AUTO (${Q.level.toUpperCase()})` : d.quality.toUpperCase();
    for (const k of TOGGLES) $(`set-${k}`).textContent = d[k] ? 'ON' : 'OFF';
  }

  result(r: { win: boolean; headline: string; sub: string; stats: [string, string][]; newRecord?: boolean }, buttons: [string, string][]) {
    const panel = document.querySelector('#s-result .panel')!;
    panel.classList.toggle('win', r.win); panel.classList.toggle('lose', !r.win);
    $('res-kicker').textContent = r.win ? 'VICTORY' : 'DEFEAT';
    this.icon($('res-ic'), r.win ? 'trophy' : 'warning');
    $('res-head').textContent = r.headline;
    $('res-sub').textContent = r.sub;
    const t = $('res-stats'); t.innerHTML = '';
    for (const [k, v] of r.stats) { const tr = document.createElement('tr'); tr.innerHTML = '<td></td><td></td>'; tr.children[0].textContent = k; tr.children[1].textContent = v; t.appendChild(tr); }
    $('res-record').classList.toggle('on', !!r.newRecord);
    const nav = $('res-btns'); nav.innerHTML = '';
    for (const [act, label] of buttons) {
      const b = document.createElement('button'); b.className = 'nav'; b.dataset.act = act; b.textContent = label;
      b.addEventListener('click', () => this.click(b)); b.addEventListener('mouseenter', () => this.focusEl(b));
      nav.appendChild(b);
    }
    this.show('result');
  }

  // ---------- Keyboard navigation of menus ----------
  private items(): HTMLElement[] {
    if (!this.screen || this.screen === 'loading') return [];
    return [...document.querySelectorAll<HTMLElement>(`#s-${this.screen} .nav`)];
  }

  private highlight() {
    const it = this.items();
    it.forEach((b, i) => b.classList.toggle('sel', i === this.sel));
    it[this.sel]?.focus({ preventScroll: true });
  }

  private focusEl(el: HTMLElement) {
    const i = this.items().indexOf(el);
    if (i >= 0 && i !== this.sel) { this.sel = i; this.highlight(); this.audio.play('hover'); }
  }

  private click(b: HTMLElement) {
    const act = b.dataset.act!;
    this.audio.play(act === 'back' ? 'back' : 'select');
    if (act === 'quality') { const o = ['auto', ...LEVELS] as const; this.settings.set('quality', o[(o.indexOf(this.settings.data.quality) + 1) % o.length]); this.syncToggles(); return; }
    const tg = TOGGLES.find((k) => k === act);
    if (tg) { this.settings.set(tg, !this.settings.data[tg]); this.syncToggles(); return; }
    this.onAction(act);
  }

  private menuKey(e: KeyboardEvent) {
    if (this.screen === 'splash') { if (!e.repeat) this.onAction('start'); return; }
    if (e.target instanceof HTMLInputElement && e.target.type !== 'range') {
      if (e.code === 'Enter' && !e.repeat) { e.preventDefault(); this.audio.play('select'); this.onAction('join'); return; }
      if (!['ArrowUp', 'ArrowDown', 'Escape'].includes(e.code)) return;   // let the player type
    }
    // Long panels (credits, how to play) scroll with the arrow keys / W S.
    if ((this.screen === 'credits' || this.screen === 'howto') && ['ArrowUp', 'ArrowDown', 'KeyW', 'KeyS'].includes(e.code)) {
      document.querySelector(`#s-${this.screen} .panel`)?.scrollBy({ top: e.code === 'ArrowUp' || e.code === 'KeyW' ? -90 : 90 });
      e.preventDefault();
      return;
    }
    const it = this.items();
    if (this.screen === 'pause' && e.code === 'Escape' && !e.repeat) { this.onAction('resume'); return; }
    if (!it.length) return;
    const cur = it[this.sel];
    const vertical = this.screen !== 'result';
    const prev = vertical ? ['ArrowUp', 'KeyW'] : ['ArrowLeft', 'KeyA'];
    const next = vertical ? ['ArrowDown', 'KeyS'] : ['ArrowRight', 'KeyD'];
    if (prev.includes(e.code)) { this.sel = (this.sel - 1 + it.length) % it.length; this.highlight(); this.audio.play('hover'); e.preventDefault(); }
    else if (next.includes(e.code)) { this.sel = (this.sel + 1) % it.length; this.highlight(); this.audio.play('hover'); e.preventDefault(); }
    else if (cur instanceof HTMLInputElement && (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'KeyA' || e.code === 'KeyD')) {
      if (e.code.startsWith('Key')) { cur.value = String(Number(cur.value) + (e.code === 'KeyD' ? 0.05 : -0.05)); cur.dispatchEvent(new Event('input')); }
      this.audio.play('tick');
    }
    else if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat && cur && !(cur instanceof HTMLInputElement)) { e.preventDefault(); this.click(cur); }
    else if ((e.code === 'Escape' || e.code === 'Backspace') && !e.repeat && ['multi', 'online', 'horror', 'howto', 'settings', 'credits'].includes(this.screen!)) { this.audio.play('back'); this.onAction('back'); }
    else if (e.code === 'Escape' && !e.repeat && this.screen === 'lobby') { this.audio.play('back'); this.onAction('leaveroom'); }
  }

  // ---------- Opening dialogue ----------
  opening(lines: string[]): Promise<void> {
    const box = $('opening'), p = $('opening-line');
    box.classList.add('on');
    return new Promise((done) => {
      let i = 0, timer = 0;
      const finish = () => { clearTimeout(timer); this.openingDone = null; p.classList.remove('show'); box.classList.remove('on'); done(); };
      this.openingDone = finish;
      const step = () => {
        if (i >= lines.length) { finish(); return; }
        p.classList.remove('show');
        timer = window.setTimeout(() => {
          const last = i === lines.length - 1;
          p.textContent = lines[i++]; p.classList.toggle('run', last); p.classList.add('show');
          this.audio.play(last ? 'gong' : 'heartbeat');
          timer = window.setTimeout(step, last ? 1100 : 1700);
        }, 380);
      };
      step();
    });
  }
  skipOpening() { this.openingDone?.(); }

  // ---------- Single player HUD ----------
  showHud(kind: 'escape' | 'catch' | 'online' | 'horror' | null) {
    document.body.dataset.hud = kind ?? '';
    $('hud-escape').classList.toggle('on', kind === 'escape');
    $('hud-catch').classList.toggle('on', kind === 'catch');
    $('hud-online').classList.toggle('on', kind === 'online');
    $('hud-horror')?.classList.toggle('on', kind === 'horror');
    $('pause-restart').style.display = kind === 'online' ? 'none' : '';
    if (!kind || kind === 'online') { this.prompt(null); this.hideExamine(); this.hideConfirm(); this.hideGauge(); $('riddle').classList.remove('on', 'docked'); $('toasts').innerHTML = ''; }
  }

  setTime(sec: number) { const el = $('h-time'); el.textContent = mmss(sec); el.classList.toggle('warn', sec <= 30); }

  setRoom(n: number, max: number) {
    $('h-room').textContent = `${n} / ${max}`;
    $('h-pips').innerHTML = Array.from({ length: max }, (_, i) => `<i class="${i < n - 1 ? 'done' : i === n - 1 ? 'cur' : ''}"></i>`).join('');
  }

  setAction(n: number, max: number, flash = false) {
    $('h-action').textContent = `${n} / ${max}`;
    const row = $('h-action-row'); row.classList.toggle('used', n === 0);
    if (flash) this.pulse(row);
  }

  setPotatoState(label: string, state: PotatoState) {
    $('h-state').textContent = label;
    (document.querySelector('#h-state-ico ellipse') as SVGElement).style.fill = hex(POTATO_LOOK[state].color);
    this.pulse($('h-state'));
  }

  setObjective(text: string) { $('h-obj').textContent = text; $('h-obj2').textContent = text; }

  riddleCard(n: number, title: string, place: string, riddle: string) {
    const r = $('riddle');
    $('r-room').textContent = `ROOM ${n} OF 6`; $('r-title').textContent = title; $('r-place').textContent = place; $('r-text').textContent = `“${riddle}”`;
    r.classList.remove('docked'); r.classList.add('on');
    clearTimeout(this.riddleTimer);
    this.riddleTimer = window.setTimeout(() => r.classList.add('docked'), 5000);
  }

  toast(text: string, kind: ToastKind = 'hint') {
    const box = $('toasts');
    while (box.children.length > 2) box.firstElementChild!.remove();
    const t = document.createElement('div'); t.className = `toast ${kind}`; t.textContent = text;
    box.appendChild(t); setTimeout(() => t.remove(), 2900);
  }

  prompt(p: { label: string; verb: string | null; used: boolean } | null) {
    const el = $('prompt');
    if (!p) { el.classList.remove('on'); return; }
    const key = `${p.label}|${p.verb}|${p.used}`;
    if (el.dataset.k !== key) {
      el.dataset.k = key;
      el.innerHTML = '<span class="pl"></span><span class="pk"><kbd>E</kbd> EXAMINE</span>';
      el.firstElementChild!.textContent = p.label;
      if (p.verb) {
        const v = document.createElement('span');
        v.className = p.used ? 'pk spent' : 'pk act';
        v.innerHTML = '<kbd>ENTER</kbd> ';
        v.append(p.used ? 'ACTION SPENT' : p.verb.toUpperCase());
        el.appendChild(v);
      }
    }
    el.classList.add('on');
  }

  get examineOpen() { return $('examine').classList.contains('on'); }
  examine(title: string, text: string, sym?: Sym) {
    $('ex-title').textContent = title; $('ex-text').textContent = text;
    const img = $<HTMLImageElement>('ex-ico');
    img.style.display = sym ? '' : 'none';
    if (sym) img.src = (symbolTexture(sym).image as HTMLCanvasElement).toDataURL();
    $('ex-hint').textContent = 'EXAMINING IS FREE · E TO CLOSE';
    $('examine').classList.add('on');
  }
  hideExamine() { $('examine').classList.remove('on'); }

  confirm(question: string, yes: () => void, no: () => void) {
    $('c-q').textContent = question;
    this.confirmCb = { yes, no };
    $('confirm').classList.add('on');
    this.audio.play('tick');
  }
  hideConfirm() { $('confirm').classList.remove('on'); this.confirmCb = null; }

  // Heat gauge: value 0..1 maps to a 270° arc starting bottom-left.
  private arc(a: number, b: number, r = 78) {
    const ang = (k: number) => (-135 + k * 270) * Math.PI / 180;
    const pt = (k: number) => `${100 + Math.sin(ang(k)) * r} ${100 - Math.cos(ang(k)) * r}`;
    return `M ${pt(a)} A ${r} ${r} 0 ${(b - a) * 270 > 180 ? 1 : 0} 1 ${pt(b)}`;
  }
  showGauge(zoneA: number, zoneB: number) {
    this.gaugeA = zoneA; this.gaugeB = zoneB;
    $('g-zone').setAttribute('d', this.arc(zoneA, zoneB));
    $('gauge').classList.remove('good', 'bad'); $('gauge').classList.add('on');
    this.setGauge(0);
  }
  setGauge(h: number) {
    const k = Math.min(1, Math.max(0, h));
    $('g-needle').setAttribute('transform', `rotate(${-135 + k * 270} 100 100)`);
    $('g-fill').setAttribute('d', k > 0.001 ? this.arc(0, k, 64) : '');
    $('g-label').textContent = k < this.gaugeA ? 'RAW' : k <= this.gaugeB ? 'GOLDEN' : 'BURNING';
  }
  gaugeResult(ok: boolean) { $('gauge').classList.add(ok ? 'good' : 'bad'); }
  hideGauge() { $('gauge').classList.remove('on'); }

  banner(text: string, kind?: 'sub' | 'small') {
    const b = $('banner');
    b.className = ''; void b.offsetWidth; // restart the animation
    b.textContent = text; b.className = `go ${kind ?? ''}`;
  }

  // ---------- Multiplayer HUD ----------
  mpNames(n: { potato: string; chef: string }) { $('mp-pname').textContent = n.potato; $('mp-cname').textContent = n.chef; }
  mpScore(wins: { 1: number; 2: number }, _potatoPlayer: 1 | 2, round: number, vsAI: boolean) {
    $('mp-round').textContent = `ROUND ${Math.max(1, round)} · BEST OF 3`;
    $('mp-score').textContent = vsAI ? `YOU ${wins[1]} - ${wins[2]} AI` : `P1 ${wins[1]} - ${wins[2]} P2`;
    $('mp-ckeys').textContent = vsAI ? 'COMPUTER CONTROLLED' : 'ARROWS · RIGHT SHIFT TRAP';
  }
  mpDash(n: number, flash = false) { const el = $('mp-dash'); el.textContent = `DASH AVAILABLE: ${n}/1`; el.classList.toggle('used', n === 0); if (flash) this.pulse(el); }
  mpTrap(n: number, flash = false) { const el = $('mp-trap'); el.textContent = `TRAP AVAILABLE: ${n}/1`; el.classList.toggle('used', n === 0); if (flash) this.pulse(el); }
  mpExit(open: boolean) { const el = $('mp-exit-row'); $('mp-exit').textContent = open ? 'EXIT: OPEN!' : 'EXIT: LOCKED'; this.icon($('mp-exit-ic'), open ? 'unlocked' : 'locked'); el.classList.toggle('open', open); if (open) this.pulse(el); }
  mpTimer(sec: number) { const el = $('mp-time'); el.textContent = String(Math.max(0, Math.ceil(sec))); el.classList.toggle('warn', sec <= 10); }
  mpFlash(which: 'dash' | 'trap') { this.pulse($(which === 'dash' ? 'mp-dash' : 'mp-trap')); }

  // ---------- Potato Hunt: connection + lobby ----------
  netStatus(status: string, detail: string | undefined, url: string | null) {
    const text = status === 'online' ? 'CONNECTED TO THE SERVER' : status === 'connecting' ? 'CONNECTING...' : status === 'reconnecting' ? 'RECONNECTING... (YOUR SEAT IS KEPT FOR 20 S)' : detail ?? 'NOT CONNECTED';
    for (const [d, t] of [['net-dot', 'net-text'], ['net-dot2', 'net-text2']]) { $(d).className = `dot ${status}`; $(t).textContent = text; }
    $('net-url').textContent = url ? `Server: ${url}` : 'This build has no multiplayer server set (VITE_MULTIPLAYER_URL). See README.';
    document.querySelectorAll<HTMLButtonElement>('#s-online [data-act=create], #s-online [data-act=join]').forEach((b) => (b.disabled = status !== 'online'));
  }

  get joinCode() { return ($<HTMLInputElement>('join-code').value || '').trim().toUpperCase(); }

  lobby(m: Extract<ServerMsg, { t: 'lobby' }>) {
    $('lobby-code').textContent = m.code;
    $('lobby-count').textContent = `PLAYERS: ${m.players.length}/${m.max}`;
    const me = m.players.find((p) => p.id === m.you);
    const list = $('lobby-list'); list.innerHTML = '';
    for (let slot = 0; slot < m.max; slot++) {
      const p = m.players.find((q) => q.slot === slot);
      const li = document.createElement('li');
      li.style.setProperty('--c', hex(SLOT_COLOR[slot]));
      if (!p) { li.className = 'empty'; li.textContent = `P${slot + 1} · waiting for a potato...`; list.appendChild(li); continue; }
      li.textContent = `P${slot + 1}${p.id === m.you ? ' (YOU)' : ''}${p.host ? ' · HOST' : ''}`;
      const st = document.createElement('span');
      st.className = `st ${!p.online ? 'off' : p.ready ? 'ok' : 'wait'}`;
      st.textContent = !p.online ? 'RECONNECTING' : p.ready ? 'READY' : 'NOT READY';
      li.appendChild(st); list.appendChild(li);
    }
    $('btn-ready').textContent = me?.ready ? 'NOT READY' : "I'M READY";
    const ok = m.players.filter((p) => p.online).length >= 2 && m.players.every((p) => p.ready || !p.online);
    const start = $<HTMLButtonElement>('btn-start');
    start.style.display = me?.host ? '' : 'none';
    start.disabled = !ok;
    $('lobby-hint').textContent = m.state === 'match' ? 'A match is running...' : me?.host ? (ok ? 'Everyone is ready. Start when you like!' : 'You are the host. Start needs 2+ players, all ready.') : 'Waiting for the host to start the match.';
    this.lobbyReady = !!me?.ready;
  }
  lobbyReady = false;

  // ---------- Potato Hunt: in-game HUD ----------
  olRound(n: number, total: number, map: string, time: number) { $('ol-round').textContent = `ROUND ${n} / ${total}`; $('ol-map').textContent = map; this.olTime(time); }
  olTime(sec: number) { const el = $('ol-time'); el.textContent = mmss(sec); el.classList.toggle('warn', sec <= 20); }
  olRole(label: string, role: Role, tag: string, color: number) {
    $('ol-rolename').textContent = label; $('ol-tag').textContent = `${tag} · YOU`; $('ol-tag').style.color = hex(color);
    $('ol-keys').textContent = role === 'chef' ? 'WASD / ARROWS MOVE · SPACE ONE TRAP' : 'WASD / ARROWS MOVE · SPACE ONE DASH';
    const P: Record<string, string> = {
      chef: '<rect x="11" y="3" width="18" height="13" rx="6" fill="#fff"/><circle cx="20" cy="24" r="10" fill="#e7ae86"/><path d="M12 28 q8 -5 16 0" stroke="#3a2416" stroke-width="3" fill="none"/>',
      raw: '<ellipse cx="20" cy="21" rx="12" ry="15" fill="#a97842"/><circle cx="13" cy="28" r="1.6" fill="#5a3a20"/><circle cx="27" cy="12" r="1.4" fill="#5a3a20"/>',
      peeled: '<circle cx="20" cy="21" r="14" fill="#f1dda0"/>',
      fries: '<rect x="9" y="4" width="4" height="20" fill="#ffc23d"/><rect x="15" y="2" width="4" height="22" fill="#ffd060"/><rect x="21" y="3" width="4" height="21" fill="#ffc23d"/><rect x="27" y="5" width="4" height="19" fill="#ffd060"/><path d="M7 20 H33 L30 38 H10 Z" fill="#c8302a"/>',
      roasted: '<ellipse cx="20" cy="22" rx="12" ry="14" fill="#c07a32"/><path d="M14 10 L26 14 M26 10 L14 14" stroke="#5a2a10" stroke-width="2"/><rect x="17" y="8" width="6" height="4" fill="#fff0a0"/>',
      burnt: '<ellipse cx="20" cy="22" rx="11" ry="13" fill="#241811"/><path d="M12 18 l6 2 M22 28 l6 -3 M24 14 l4 1" stroke="#ff5a1f" stroke-width="1.6"/>',
    };
    const eyes = role === 'chef' ? '' : '<circle cx="15.5" cy="19" r="3" fill="#fff"/><circle cx="24.5" cy="19" r="3" fill="#fff"/><circle cx="15.5" cy="19.5" r="1.5" fill="#111"/><circle cx="24.5" cy="19.5" r="1.5" fill="#111"/>';
    $('ol-portrait').innerHTML = (P[role] ?? P.raw) + eyes;
  }
  olAbility(kind: 'DASH' | 'TRAP', n: number, flash = false) { const el = $('ol-ability'); el.textContent = `${kind} AVAILABLE: ${n}/1`; el.classList.toggle('used', n === 0); if (flash) this.pulse(el); }
  olKey(text: string, cls: 'none' | 'mine' | 'taken' | 'dropped') { const el = $('ol-key'); el.textContent = text; el.className = cls; this.pulse(el); }
  olExit(open: boolean) { const el = $('ol-exit'); el.textContent = open ? 'EXIT GATE: OPENS FOR YOU!' : 'EXIT GATE: OPENS ONLY FOR THE MINI POTATO'; el.classList.toggle('open', open); }
  olAlive(a: number, t: number) { $('ol-alive').textContent = `POTATOES LEFT: ${a} / ${t}`; }
  olScores(scores: Score[], me: string) {
    const box = $('ol-scores'); box.innerHTML = '';
    for (const s of scores) { const e = document.createElement('span'); e.style.setProperty('--c', hex(SLOT_COLOR[s.slot])); e.className = s.id === me ? 'me' : ''; e.textContent = `P${s.slot + 1}: ${s.wins}`; box.appendChild(e); }
  }
  olNet(status: string, rtt: number) { $('ol-dot').className = `dot ${status}`; $('ol-net').textContent = status === 'online' ? `ONLINE · ${Math.round(rtt)} MS` : status.toUpperCase(); }
  olHidden(on: boolean) { $('ol-hidden').classList.toggle('on', on); }
  olCompass(angle: number | null) { const c = $('ol-compass'); c.classList.toggle('on', angle !== null); if (angle !== null) c.style.transform = `rotate(${angle}rad)`; }
  olSpectate(text: string | null) { const el = $('ol-spec'); el.classList.toggle('on', !!text); if (text) el.textContent = text; }

  // ---------- The Last Potato ----------
  hrRoom(n: number, title: string) { $('hr-room').textContent = `CHAMBER ${n} / 6`; $('hr-title').textContent = title; }
  hrAware(text: string, state: string) { const el = $('hr-eye'); if (el.dataset.s !== state) { el.dataset.s = state; el.className = `hr-eye hpanel ${state}`; $('hr-aware').textContent = text; } }
  hrItems(o: { plate: number | null; candle: number | null; lit: boolean; camo: number | null; marks: { sym: Sym; room: number }[] }) {
    const set = (id: string, v: number | null, label: string) => { const el = $(id); el.classList.toggle('on', v !== null); el.classList.toggle('used', v === 0); if (v !== null) el.textContent = `${label} ${v}/1`; };
    set('hr-plate', o.plate, 'PLATE (Q)'); set('hr-camo', o.camo, 'DISGUISE (C)');
    const c = $('hr-candle'); c.classList.toggle('on', o.candle !== null); c.classList.toggle('off', !o.lit);
    if (o.candle !== null) $('hr-candle-fill').style.width = `${Math.round(o.candle * 100)}%`;
    const key = o.marks.map((m) => m.sym).join(',');
    const box = $('hr-marks');
    if (box.dataset.k !== key) {
      box.dataset.k = key; box.innerHTML = '';
      for (const m of o.marks) { const f = document.createElement('figure'); const im = document.createElement('img'); im.src = this.symUrl(m.sym); f.append(im, `CH. ${m.room}`); box.appendChild(f); }
    }
  }
  private symCache = new Map<string, string>();
  private symUrl(sym: Sym) { let u = this.symCache.get(sym); if (!u) { u = (symbolTexture(sym).image as HTMLCanvasElement).toDataURL(); this.symCache.set(sym, u); } return u; }
  private codeClick: number | null = null; private codeOk = false; private codeCancel = false;
  codePanel(opts: Sym[], code: Sym[]) {
    const cp = $('codepanel');
    if (!cp.classList.contains('on')) {
      cp.classList.add('on');
      const o = $('code-opts'); o.innerHTML = '';
      opts.forEach((sym, i) => { const b = document.createElement('button'); const im = document.createElement('img'); im.src = this.symUrl(sym); b.append(im, `${i + 1}`); b.addEventListener('click', () => (this.codeClick = i)); o.appendChild(b); });
      cp.querySelectorAll<HTMLButtonElement>('[data-code]').forEach((b) => (b.onclick = () => { const k = b.dataset.code; if (k === 'ok') this.codeOk = true; else if (k === 'cancel') this.codeCancel = true; else this.codeClick = -1; }));
    }
    const sl = $('code-slots'), key = code.join(',');
    if (sl.dataset.k !== key || !sl.children.length) {
      sl.dataset.k = key; sl.innerHTML = '';
      for (let i = 0; i < 3; i++) { const d = document.createElement('div'); if (code[i]) { const im = document.createElement('img'); im.src = this.symUrl(code[i]); d.appendChild(im); } sl.appendChild(d); }
    }
  }
  codeClicked() { const c = this.codeClick; this.codeClick = null; return c; }
  codeSubmitted() { const c = this.codeOk; this.codeOk = false; return c; }
  codeCancelled() { const c = this.codeCancel; this.codeCancel = false; return c; }
  hideCode() { $('codepanel').classList.remove('on'); }

  private pulse(el: HTMLElement) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
}
