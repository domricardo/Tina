// Menus: main, free-mode setup, missions, brief, garage, settings, layout editor, pause, results.
import { TRUCKS, TRAILERS, PAINTS, ACCESSORIES, QUALITY } from './data.js';
import { MISSIONS, levelFromXp, xpForLevel } from './missions.js';
import { fmtTime } from './util.js';
import { writeSave, resetSave } from './save.js';

const CAT_COL = { 'Exame': '#35d0ff', 'Docas': '#ff7a1a', 'Apertado': '#ff4d6d', 'Treino': '#34c759', 'Estacionamento': '#ffcc00', 'Marcha-atrás': '#b07cff', 'Entregas': '#4dd4ac' };
const CAT_TIP = {
  'Exame': 'Na prova não há linhas-guia. Faz a manobra devagar, usa os dois espelhos e para antes de tocar em qualquer cone: cada correção conta.',
  'Docas': 'Alinha o conjunto antes de recuar: posiciona o trator em ângulo com a doca, recua pelo lado do condutor e corrige cedo com pequenos movimentos do volante.',
  'Apertado': 'Num espaço apertado, a traseira do trator varre para fora quando viras. Vigia o espelho do lado oposto à curva e avança mais do que pensas antes de virar.',
  'Treino': 'Sente o comprimento do conjunto: o reboque corta a curva por dentro. Abre a trajetória e acompanha o eixo traseiro do reboque no espelho.',
  'Estacionamento': 'Para dentro da zona com o conjunto direito. Endireita o reboque nos últimos metros e confirma as duas linhas nos espelhos.',
  'Marcha-atrás': 'Em marcha-atrás roda o volante para o lado contrário ao que queres que o reboque vá. Movimentos pequenos; se o ângulo crescer demais, avança e recomeça.',
  'Entregas': 'Respeita os limites e os semáforos. Antecipa as curvas: entra largo, roda tarde e vigia o reboque no espelho interior da curva.',
};
const TIPS = [
  'Antes de qualquer marcha-atrás, sai e observa o espaço: no jogo usa a câmara «Sair e ver».',
  'Volante para a esquerda em marcha-atrás = traseira do reboque vai para a direita. Pensa na mão no fundo do volante.',
  'Numa curva à direita, o reboque corta por dentro: avança até o eixo traseiro do reboque passar o passeio antes de virar.',
  'Se o ângulo entre o trator e o reboque passar dos 45°, avança para endireitar em vez de insistir.',
  'Mantém as rodas a rodar quando mexes o volante: rodar parado gasta pneus e direção.',
  'Recua sempre pelo lado do condutor quando puderes: vês a manobra pelo teu espelho e pela janela.',
  'Após engatar: puxa contra o travão do reboque (teste de tração) antes de arrancar.',
  'Na rotunda, a traseira do reboque passa muito mais perto do separador do que a cabine: dá espaço.',
  'Desce as rampas na mesma mudança em que as subirias e usa o retarder para não aquecer os travões.',
  'O espelho grande-angular mostra o eixo traseiro do reboque: é a referência para passeios e cones.',
];

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

export const FREE_LOCS = [
  { id: 'stop', name: 'Paragem de Camiões', desc: 'Junto à bomba de combustível', spawn: { x: 120, z: -160, h: 0 } },
  { id: 'yard', name: 'Centro de Formação', desc: 'Grande área de manobras', spawn: { x: -235, z: -200, h: 0 } },
  { id: 'ind', name: 'Zona Industrial', desc: 'Armazéns e docas de carga', spawn: { x: 120, z: 245, h: Math.PI / 2 } },
  { id: 'ring', name: 'Autoestrada A1', desc: 'Anel de alta velocidade', spawn: { x: 448.1, z: -250, h: 0 } },
];
const CARGOS = [{ id: 0, name: 'Vazio', kg: 0 }, { id: 1, name: 'Ligeira • 8 t', kg: 8000 }, { id: 2, name: 'Média • 16 t', kg: 16000 }, { id: 3, name: 'Pesada • 25 t', kg: 25000 }];

export class UI {
  constructor(game) {
    this.game = game;
    this.stack = [];
    this.freeSel = { loc: 'stop', trailer: 'curtain', cargo: 2 };
    this.mTab = 'Todos';
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      this.game.audio.init();
      this.game.audio.ui();
      this.act(b.dataset.act, b);
    });
  }
  get save() { return this.game.save; }
  show(id, push = true) {
    $$('.screen').forEach(s => s.classList.remove('show'));
    if (id) { $('#' + id).classList.add('show'); if (push) this.stack.push(id); }
    this.current = id;
    this.game.onScreen(id);
    if (id === 'menu') this.refreshMenu();
    if (id === 'missions') this.renderMissions();
    if (id === 'garage') this.renderGarage();
    if (id === 'settings') this.renderSettings();
    if (id === 'free') this.renderFree();
  }
  modal(id, on) { $('#' + id).classList.toggle('show', on); }
  back() {
    if ($('#brief').classList.contains('show')) return this.modal('brief', false);
    if (this.current === 'settings' && this.fromPause) { this.fromPause = false; this.show(null, false); this.modal('pause', true); return; }
    if (['free', 'missions', 'garage', 'settings'].includes(this.current)) { this.stack.pop(); this.show('menu', false); return; }
    return false;
  }
  act(a, el) {
    const g = this.game;
    switch (a) {
      case 'free': this.show('free'); break;
      case 'missions': this.show('missions'); break;
      case 'nextUp': if (this.nextUp) { this.show('missions'); this.openBrief(this.nextUp); } break;
      case 'garage': this.show('garage'); break;
      case 'settings': this.show('settings'); break;
      case 'back': this.back(); break;
      case 'startFree': g.startFree(this.freeSel); break;
      case 'closeBrief': this.modal('brief', false); break;
      case 'startMission': this.modal('brief', false); g.startMission(this.briefMission); break;
      case 'resume': g.resume(); break;
      case 'restart': this.modal('results', false); g.restart(); break;
      case 'quit': this.modal('results', false); g.quitToMenu(); break;
      case 'next': this.modal('results', false); { const ord = MISSIONS.slice().sort((a, b) => a.level - b.level); const i = ord.indexOf(g.lastMissionDef); const n = ord[i + 1]; if (n && levelFromXp(this.save.xp) >= n.level) g.startMission(n); else g.quitToMenu('missions'); } break;
      case 'pauseSettings': this.fromPause = true; this.modal('pause', false); this.show('settings', false); break;
      case 'editLayout': this.modal('pause', false); this.startEditor(); break;
      case 'edMinus': g.controls.scaleSelected(1 / 1.1); break;
      case 'edPlus': g.controls.scaleSelected(1.1); break;
      case 'edReset': g.controls.resetLayout(); break;
      case 'edSave': this.stopEditor(true); break;
    }
  }
  // ---------------------------------------------------------------- menu
  refreshMenu() {
    const s = this.save;
    const lvl = levelFromXp(s.xp);
    const a = xpForLevel(lvl), b = xpForLevel(lvl + 1);
    $('#pf-level').textContent = lvl;
    $('#pf-xp').style.width = ((s.xp - a) / (b - a) * 100) + '%';
    $('#pf-xptxt').textContent = `${s.xp - a} / ${b - a} XP`;
    $('#pf-credits').textContent = s.credits.toLocaleString('pt-PT');
    const t = TRUCKS.find(t => t.id === s.selected);
    $('#pf-truck').textContent = t ? t.name : '';
    const stars = Object.values(s.missions).reduce((a, m) => a + (m.stars || 0), 0);
    $('#pf-stats').innerHTML = `${s.stats.km.toFixed(1)} KM CONDUZIDOS<br>${stars} / ${MISSIONS.length * 3} ESTRELAS • ${s.stats.missions} DESAFIOS`;
    // next suggested challenge: first unlocked one without 3 stars (unplayed first)
    const open = MISSIONS.filter(m => lvl >= m.level);
    const nx = open.find(m => !(s.missions[m.id] || {}).stars) || open.find(m => (s.missions[m.id] || {}).stars < 3) || null;
    this.nextUp = nx;
    $('#next-card').classList.toggle('hidden', !nx);
    if (nx) { const st = (s.missions[nx.id] || {}).stars || 0; $('#nc-title').textContent = nx.title; $('#nc-sub').textContent = `${nx.cat} • ${st ? 'melhorar ' + '★'.repeat(st) : 'por fazer'}`; }
    $('#tip-txt').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
  }
  // ---------------------------------------------------------------- free
  renderFree() {
    const mk = (cont, items, key, label) => {
      const el = $(cont); el.innerHTML = '';
      for (const it of items) {
        const b = document.createElement('button');
        b.innerHTML = label(it);
        b.classList.toggle('on', this.freeSel[key] === it.id);
        b.onclick = () => { this.freeSel[key] = it.id; this.game.audio.ui(); this.renderFree(); };
        el.appendChild(b);
      }
    };
    mk('#free-loc', FREE_LOCS, 'loc', (l) => `${l.name}<small>${l.desc}</small>`);
    mk('#free-trailer', [{ id: 'none', name: 'Sem reboque (só trator)' }, ...Object.values(TRAILERS)], 'trailer', (t) => t.name);
    mk('#free-cargo', CARGOS, 'cargo', (c) => c.name);
    $('#free-cargo').parentElement.querySelectorAll('h3')[1].style.display = this.freeSel.trailer === 'none' ? 'none' : '';
    $('#free-cargo').style.display = this.freeSel.trailer === 'none' ? 'none' : '';
  }
  cargoKg(i) { return CARGOS[i].kg; }
  // ---------------------------------------------------------------- missions
  renderMissions() {
    const s = this.save, lvl = levelFromXp(s.xp);
    const cats = ['Todos', 'Exame', 'Docas', 'Apertado', 'Treino', 'Estacionamento', 'Marcha-atrás', 'Entregas'];
    const tabs = $('#mtabs'); tabs.innerHTML = '';
    for (const c of cats) { const b = document.createElement('button'); const ms = c === 'Todos' ? MISSIONS : MISSIONS.filter(m => m.cat === c); b.innerHTML = `${c}<em>${ms.reduce((a, m) => a + ((s.missions[m.id] || {}).stars || 0), 0)}/${ms.length * 3}</em>`; b.classList.toggle('on', c === this.mTab); b.onclick = () => { this.mTab = c; this.game.audio.ui(); this.renderMissions(); }; tabs.appendChild(b); }
    const stars = Object.values(s.missions).reduce((a, m) => a + (m.stars || 0), 0);
    $('#stars-total').textContent = `★ ${stars} / ${MISSIONS.length * 3}`;
    const grid = $('#mgrid'); grid.innerHTML = '';
    const order = MISSIONS.slice().sort((a, b) => a.level - b.level);
    for (const m of order) {
      if (this.mTab !== 'Todos' && m.cat !== this.mTab) continue;
      const rec = s.missions[m.id] || {};
      const locked = lvl < m.level;
      const b = document.createElement('button');
      const st = rec.stars || 0;
      b.className = 'mcard' + (locked ? ' locked' : '') + (st === 3 ? ' done' : '');
      b.dataset.lvl = m.level;
      b.style.setProperty('--cc', CAT_COL[m.cat] || '#ffb15c');
      const diff = Math.min(5, m.level + (m.exam ? 1 : 0) + ((m.pullups || 9) <= 3 ? 1 : 0));
      const tags = [];
      if (m.exam) tags.push('<span class="ex">Prova C+E</span>');
      if (m.timeLimit) tags.push('<span>⏱ Tempo</span>');
      if (m.rules) tags.push('<span>Trânsito</span>');
      if (m.drop) tags.push('<span>Desengate</span>');
      if (m.detached) tags.push('<span>Engate</span>');
      if (m.pullups !== undefined) tags.push(`<span>${m.pullups} correções</span>`);
      b.innerHTML = `<div class="mc-cat">${m.cat}<span class="mc-diff">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= diff ? 'on' : ''}"></i>`).join('')}</span></div><h4>${m.title}</h4><p>${m.desc}</p>
        <div class="mc-tags">${tags.slice(0, 3).join('')}</div>
        <div class="mc-foot"><span class="st">${'★'.repeat(st)}<i>${'★'.repeat(3 - st)}</i></span><span>${locked ? '' : rec.best ? 'Recorde ' + rec.best : '+' + m.reward.cr.toLocaleString('pt-PT') + ' €'}</span></div>`;
      b.onclick = () => { this.game.audio.ui(); if (locked) { this.game.toastMenu(`Desbloqueia no nível ${m.level}`); return; } this.openBrief(m); };
      grid.appendChild(b);
    }
  }
  openBrief(m) {
    this.briefMission = m;
    $('#b-cat').textContent = m.cat;
    $('#b-title').textContent = m.title;
    $('#b-desc').textContent = m.desc;
    $('#b-tip').innerHTML = CAT_TIP[m.cat] ? '<b>Dica:</b> ' + CAT_TIP[m.cat] : '';
    const rec = this.save.missions[m.id] || {};
    const tr = TRAILERS[m.trailer];
    $('#b-info').innerHTML = `
      <div><small>Reboque</small><b>${tr ? tr.name : '—'}</b></div>
      <div><small>Carga</small><b>${(m.cargo / 1000).toFixed(0)} t</b></div>
      <div><small>${m.timeLimit ? 'Tempo limite' : 'Tempo alvo'}</small><b>${fmtTime(m.timeLimit || m.par)}</b></div>
      <div><small>Recompensa</small><b>${m.reward.cr.toLocaleString('pt-PT')} € • ${m.reward.xp} XP</b></div>
      <div><small>Melhor</small><b>${rec.best || '—'}</b></div>
      <div><small>Estrelas</small><b style="color:#ffcc00">${'★'.repeat(rec.stars || 0) || '—'}</b></div>
      <div><small>Regras de trânsito</small><b>${m.rules ? 'Sim' : 'Não'}</b></div>
      <div><small>Camião</small><b>${TRUCKS.find(t => t.id === this.save.selected).name}</b></div>`;
    this.modal('brief', true);
  }
  // ---------------------------------------------------------------- results
  showResults(r, def, replay) {
    $('#r-stars').innerHTML = '★'.repeat(r.stars) + '<i>' + '★'.repeat(3 - r.stars) + '</i>';
    $('#r-title').textContent = r.success ? 'Desafio concluído!' : 'Desafio falhado';
    $('#r-sub').textContent = r.success ? `${def.title} • ${fmtTime(r.time)}` : r.reason;
    $('#r-rows').innerHTML = r.rows.map(([k, v]) => `<div><span>${k}</span><span class="${v < 0 ? 'neg' : 'pos'}">${v > 0 && k !== 'Base' ? '+' : ''}${v}</span></div>`).join('') + `<div class="total"><span>Pontuação</span><span>${r.score}</span></div>`;
    $('#r-reward').innerHTML = r.success ? `<span style="color:#ffcc00">+${r.credits.toLocaleString('pt-PT')} €</span><span style="color:#35d0ff">+${r.xp} XP</span>${r.levelUp ? '<span style="color:#34c759">NOVO NÍVEL ' + r.levelUp + '!</span>' : ''}` : '';
    $('#r-next').style.display = r.success ? '' : 'none';
    this.modal('results', true);
    const cv = $('#r-canvas');
    if (replay && cv) requestAnimationFrame(() => replay.drawReplay(cv, replay));
  }
  // ---------------------------------------------------------------- garage
  renderGarage() {
    const s = this.save;
    if (!this.gSel) this.gSel = s.selected;
    const lvl = levelFromXp(s.xp);
    $('#g-credits').textContent = s.credits.toLocaleString('pt-PT');
    const list = $('#g-list'); list.innerHTML = '';
    for (const t of TRUCKS) {
      const own = s.owned.includes(t.id);
      const b = document.createElement('button');
      b.className = 'tcard' + (t.id === this.gSel ? ' on' : '');
      b.innerHTML = `<b>${t.name}</b><small>${t.tag} • ${t.hp} cv</small><span class="price ${own ? 'own' : ''}">${own ? (s.selected === t.id ? 'EM USO' : 'TEU') : (lvl < t.level ? '🔒 Nv ' + t.level : t.price.toLocaleString('pt-PT') + ' €')}</span>`;
      b.onclick = () => { this.gSel = t.id; this.game.audio.ui(); this.renderGarage(); this.game.showGarageTruck(t.id); };
      list.appendChild(b);
    }
    const t = TRUCKS.find(x => x.id === this.gSel);
    const own = s.owned.includes(t.id);
    const cu = s.custom[t.id] || (s.custom[t.id] = { color: t.color, accessories: [] });
    $('#g-name').textContent = t.name;
    $('#g-specs').innerHTML = `<div><small>Potência</small>${t.hp} cv</div><div><small>Binário</small>${t.torque} Nm</div><div><small>Tara</small>${(t.mass / 1000).toFixed(1)} t</div><div><small>Eixos</small>${t.axles === 3 ? (t.id === 'titan' ? '6x4' : '6x2') : '4x2'}</div><div><small>Caixa</small>12 + 2 vel.</div><div><small>Cabine</small>${t.style.nose === 'long' ? 'Capô longo' : 'Cab-over'}</div>`;
    const sw = $('#g-paint'); sw.innerHTML = '';
    for (const c of PAINTS) {
      const b = document.createElement('button'); b.style.background = c; b.classList.toggle('on', cu.color === c);
      b.onclick = () => { if (!own) return this.game.toastMenu('Compra o camião para o personalizar'); cu.color = c; writeSave(s); this.game.audio.ui(); this.renderGarage(); this.game.showGarageTruck(t.id, true); };
      sw.appendChild(b);
    }
    const ac = $('#g-acc'); ac.innerHTML = '';
    for (const a of ACCESSORIES) {
      const has = cu.accessories.includes(a.id);
      const owned = (cu.ownedAcc || []).includes(a.id);
      const b = document.createElement('button'); b.classList.toggle('on', has);
      b.innerHTML = `<span>${a.name}</span><span>${has ? 'Instalado' : owned ? 'Instalar' : a.price.toLocaleString('pt-PT') + ' €'}</span>`;
      b.onclick = () => {
        if (!own) return this.game.toastMenu('Compra o camião para o personalizar');
        this.game.audio.ui();
        if (has) cu.accessories = cu.accessories.filter(x => x !== a.id);
        else if (owned) cu.accessories.push(a.id);
        else { if (s.credits < a.price) return this.game.toastMenu('Créditos insuficientes'); s.credits -= a.price; (cu.ownedAcc = cu.ownedAcc || []).push(a.id); cu.accessories.push(a.id); }
        writeSave(s); this.renderGarage(); this.game.showGarageTruck(t.id, true);
      };
      ac.appendChild(b);
    }
    const btn = $('#g-action');
    if (own) { btn.textContent = s.selected === t.id ? 'EM USO' : 'SELECIONAR'; btn.disabled = s.selected === t.id; btn.onclick = () => { s.selected = t.id; writeSave(s); this.game.audio.ui(); this.renderGarage(); }; }
    else if (lvl < t.level) { btn.textContent = `NÍVEL ${t.level} NECESSÁRIO`; btn.disabled = true; }
    else {
      btn.textContent = `COMPRAR • ${t.price.toLocaleString('pt-PT')} €`; btn.disabled = s.credits < t.price;
      btn.onclick = () => { if (s.credits < t.price) return; s.credits -= t.price; s.owned.push(t.id); s.selected = t.id; writeSave(s); this.game.audio.success(); this.renderGarage(); };
    }
  }
  // ---------------------------------------------------------------- settings
  renderSettings() {
    const s = this.save.settings, g = this.game;
    const body = $('#set-body'); body.innerHTML = '';
    const sec = (title) => { const d = document.createElement('div'); d.className = 'glass set-sec'; d.innerHTML = `<h3>${title}</h3>`; body.appendChild(d); return d; };
    const row = (parent, label, ctl) => { const r = document.createElement('div'); r.className = 'set-row'; r.innerHTML = `<span>${label}</span>`; r.appendChild(ctl); parent.appendChild(r); };
    const seg = (key, opts, after) => {
      const d = document.createElement('div'); d.className = 'seg';
      for (const [v, l] of opts) { const b = document.createElement('button'); b.textContent = l; b.classList.toggle('on', s[key] === v); b.onclick = () => { s[key] = v; this.persist(); after && after(v); g.audio.ui(); this.renderSettings(); }; d.appendChild(b); }
      return d;
    };
    const tog = (key, after) => { const b = document.createElement('button'); b.className = 'tog' + (s[key] ? ' on' : ''); b.onclick = () => { s[key] = !s[key]; this.persist(); after && after(s[key]); g.audio.ui(); this.renderSettings(); }; return b; };
    const range = (key, min, max, step, after) => { const i = document.createElement('input'); i.type = 'range'; i.min = min; i.max = max; i.step = step; i.value = s[key]; i.oninput = () => { s[key] = parseFloat(i.value); after && after(s[key]); }; i.onchange = () => this.persist(); return i; };
    const btn = (label, fn, cls = '') => { const b = document.createElement('button'); b.className = 'set-btn ' + cls; b.textContent = label; b.onclick = fn; return b; };
    const gfx = sec('Gráficos');
    row(gfx, 'Qualidade', seg('quality', Object.entries(QUALITY).map(([k, q]) => [k, q.name]), () => g.applyGraphics()));
    row(gfx, 'Resolução dinâmica (mantém FPS)', tog('dynamicRes'));
    row(gfx, 'Hora do dia', seg('timeOfDay', [['day', 'Dia'], ['sunset', 'Pôr do sol']], () => g.applyTimeOfDay()));
    row(gfx, 'Tráfego', seg('traffic', [['off', 'Sem'], ['low', 'Pouco'], ['normal', 'Normal']], () => g.applyTraffic()));
    row(gfx, 'Mostrar FPS', tog('showFps'));
    const sim = sec('Simulação (treino para a vida real)');
    row(sim, 'Modo', seg('sim', [['real', 'Realista'], ['arcade', 'Arcade']], (v) => { if (g.phys) { g.phys.realistic = v === 'real'; } g.controls.applyMode(); }));
    const info = document.createElement('div'); info.className = 'set-note';
    info.textContent = 'Realista: arranque com chave e pressão de ar, volante com 4,4 voltas, auto-centragem só em andamento, engate com linhas e apoios, deteção de passeios, regras de trânsito completas e exames só com vista de cabine.';
    sim.appendChild(info);
    row(sim, 'Pedal de embraiagem (caixa manual, pode ir abaixo)', tog('clutch', (v) => { if (g.phys) g.phys.clutchManual = v; g.controls.applyMode(); }));
    row(sim, 'Exames: só vista de cabine + retrovisores', tog('examCockpit'));
    row(sim, 'Retrovisores seguem o reboque (ajuda)', tog('mirrorFollow', (v) => { g.mirrors.follow = v; }));
    row(sim, 'Linhas-guia de marcha-atrás (fora dos exames)', tog('guide'));
    row(sim, 'Retrovisores (arrasta o espelho no ecrã para ajustar)', btn('Repor posição', () => { g.mirrors.adj = { L: { yaw: 0, pitch: 0 }, R: { yaw: 0, pitch: 0 } }; s.mirrorAdj = null; this.persist(); g.audio.ui(); }));
    const ctl = sec('Condução e controlos');
    row(ctl, 'Caixa de velocidades', seg('transmission', [['auto', 'Automática'], ['manual', 'Manual']], (v) => g.phys && g.phys.setAuto(v === 'auto')));
    row(ctl, 'Direção', seg('steering', [['wheel', 'Volante'], ['buttons', 'Botões'], ['tilt', 'Inclinação']], () => g.controls.applyMode()));
    row(ctl, 'Sensibilidade da direção', range('steerSens', 0.5, 2, 0.05));
    row(ctl, 'Assistência de direção (só modo Arcade)', tog('steerAssist'));
    row(ctl, 'Opacidade dos controlos', range('controlsOpacity', 0.3, 1, 0.05, () => g.controls.applyMode()));
    row(ctl, 'Retrovisores no ecrã', tog('hudMirrors', () => g.onResize()));
    row(ctl, 'Câmara inicial', seg('camera', [['cockpit', 'Cabine'], ['chase', 'Exterior']]));
    const bb = document.createElement('div'); bb.style.display = 'flex'; bb.style.gap = '6px';
    bb.appendChild(btn('Editar layout', () => { this.show(null, false); this.startEditor(true); }));
    bb.appendChild(btn('Calibrar inclinação', () => { g.controls.calibrateTilt(); g.toastMenu('Inclinação calibrada'); }));
    row(ctl, 'Controlos táteis', bb);
    const au = sec('Áudio');
    const vol = () => g.audio.setVolumes({ master: s.volMaster, engine: s.volEngine, ambient: s.volAmbient });
    row(au, 'Volume geral', range('volMaster', 0, 1, 0.05, vol));
    row(au, 'Motor', range('volEngine', 0, 1, 0.05, vol));
    row(au, 'Ambiente', range('volAmbient', 0, 1, 0.05, vol));
    const gm = sec('Jogo');
    row(gm, 'Repor todo o progresso', btn('Repor', () => { if (confirm('Apagar todo o progresso?')) { g.save = resetSave(); g.controls.resetLayout(); this.renderSettings(); g.toastMenu('Progresso reposto'); } }, 'danger'));
    const help = document.createElement('div'); help.className = 'muted'; help.style.fontSize = '.75em'; help.style.lineHeight = '1.5'; help.style.marginTop = '8px';
    help.innerHTML = 'Teclado: W/S acelerar/travar • A/D direção • E/Q mudanças • Espaço travão de mão • C câmara • L luzes • Z/X piscas • F 4 piscas • R retarder • T engatar • H buzina • M modo caixa';
    gm.appendChild(help);
  }
  persist() { writeSave(this.save); }
  // ---------------------------------------------------------------- layout editor
  startEditor(fromSettings) {
    const g = this.game;
    this.editorFromSettings = !!fromSettings;
    $('#editor').classList.remove('hidden');
    $('#controls').classList.remove('hidden');
    g.controls.startEdit((id) => { $('#ed-sel').textContent = 'Selecionado: ' + id; });
  }
  stopEditor(save) {
    const g = this.game;
    g.controls.stopEdit();
    $('#editor').classList.add('hidden');
    if (save) { this.save.layout = g.controls.layout; this.persist(); g.toastMenu('Layout guardado'); }
    if (this.editorFromSettings) { $('#controls').classList.add('hidden'); this.show('settings', false); }
    else g.resume();
  }
}
