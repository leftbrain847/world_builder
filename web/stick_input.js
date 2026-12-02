// The move stick's rules on the street, kept pure (no DOM, no three.js) so node tests can check them:
// which side of the screen a touch belongs to, what a tap on the ground does, when the Walk/Run/Stop pill shows,
// and the player's settings (kept on this device like the flip setting).
// The stick itself (dead zone, curve, camera-relative direction) is the engine's: vendor/3d_engine/stick.js.

export const STICK_UI = {
  side: 0.45, // the stick's share of the screen width, from its edge: a touch there moves, the rest looks around
  knob: 0.42, // knob diameter as a share of the base's
};

/** The player's settings: move with the stick or by tapping, which side the stick is on, show the gait pill anyway. */
export const STICK_PREFS = { move: 'stick', hand: 'left', pill: false };

const MOVES = ['stick', 'tap'], HANDS = ['left', 'right'];

/** Settings from storage (a localStorage-like object), falling back to STICK_PREFS for anything missing or wrong. */
export function loadStickPrefs(storage, key) {
  let raw = null;
  try { raw = JSON.parse(storage?.getItem(key) || 'null'); } catch { raw = null; }
  const p = { ...STICK_PREFS };
  if (raw && typeof raw === 'object') {
    if (MOVES.includes(raw.move)) p.move = raw.move;
    if (HANDS.includes(raw.hand)) p.hand = raw.hand;
    if (typeof raw.pill === 'boolean') p.pill = raw.pill;
  }
  return p;
}

/** Keep the settings (ignores a storage that throws: private mode, full). Returns the cleaned settings. */
export function saveStickPrefs(storage, key, prefs) {
  const p = loadStickPrefs({ getItem: () => JSON.stringify(prefs) }, key);
  try { storage?.setItem(key, JSON.stringify(p)); } catch {}
  return p;
}

/** Is a touch at x (px from the left of a view width px wide) on the stick's side? */
export function onStickSide(x, width, prefs = STICK_PREFS, ui = STICK_UI) {
  if (!(width > 0)) return false;
  return prefs.hand === 'right' ? x >= width * (1 - ui.side) : x < width * ui.side;
}

/** A touch that never went further than slop px from where it came down is a tap; anything more is a drag. */
export const isTap = (down, at, slop) => Math.hypot(at.x - down.x, at.y - down.y) <= slop;

/**
 * What a tap on open ground does (after people, doors, vehicles, ladders and seats have had their turn):
 * 'jump' (Explore: the explorer goes there), 'walk' (tap to go: only when moving by tapping), or 'none' (the stick
 * moves you, so a stray tap on the street doesn't send you off).
 */
export function groundTap(prefs, mode) {
  if (mode === 'explore') return 'jump';
  return prefs.move === 'tap' ? 'walk' : 'none';
}

/** Should the Walk/Run/Stop pill show for this view? Not in the city or Explore; with the stick only if asked for. */
export const gaitPillShown = (prefs, view) => view !== 'city' && view !== 'explore' && (prefs.move === 'tap' || !!prefs.pill);
