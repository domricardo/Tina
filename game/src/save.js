// Persistent progress & settings (localStorage, offline)
import { DEFAULT_SETTINGS } from './data.js';

const KEY = 'rotapesada_save_v1';
export function defaultSave() {
  return {
    credits: 3000, xp: 0,
    owned: ['vanguard'], selected: 'vanguard',
    custom: {}, // truckId -> {color, accessories:[]}
    missions: {}, // id -> {stars, best}
    settings: { ...DEFAULT_SETTINGS },
    layout: null,
    stats: { km: 0, missions: 0, deliveries: 0 },
    tutorialSeen: false,
  };
}
export function loadSave() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultSave();
    const s = JSON.parse(raw);
    const d = defaultSave();
    return { ...d, ...s, settings: { ...d.settings, ...(s.settings || {}) }, stats: { ...d.stats, ...(s.stats || {}) } };
  } catch (e) { return defaultSave(); }
}
export function writeSave(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* storage full / disabled */ }
}
export function resetSave() { localStorage.removeItem(KEY); return defaultSave(); }
