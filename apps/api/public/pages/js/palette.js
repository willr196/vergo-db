/**
 * ?palette=<name> on any public page tries an accent preset from
 * vergo-theme.css for the rest of the visit; ?palette=default clears it.
 * Loaded in <head> without defer so the page paints in the chosen colour.
 * The canonical tag never carries the parameter, so it is never indexed.
 */
// Marks the page as running JavaScript before it paints, so the planner can
// draw its blanks as they will look (planner.css, .js) instead of native
// controls that jump when planner.js swaps them in.
document.documentElement.classList.add('js');

(function () {
  'use strict';
  var PALETTES = ['emerald', 'mint', 'ice'];
  var KEY = 'vergo-palette';
  var store = null;
  try { store = window.sessionStorage; } catch (e) { /* blocked: the URL alone works */ }
  var chosen = null;
  try {
    var asked = new URLSearchParams(window.location.search).get('palette');
    if (asked === 'default' && store) store.removeItem(KEY);
    else if (PALETTES.indexOf(asked) !== -1) {
      chosen = asked;
      if (store) store.setItem(KEY, asked);
    }
    if (!chosen && store && asked !== 'default') chosen = store.getItem(KEY);
  } catch (e) { /* ignore */ }
  if (chosen && PALETTES.indexOf(chosen) !== -1) document.documentElement.setAttribute('data-palette', chosen);

  // The gates open onto the planner the first time a visit reaches the homepage
  // (planner.css, "the gates"). Decided here, before paint, so the page never
  // shows and then gets covered. Not for a link into a plan or a preset blank,
  // and not where storage is blocked: they'd play on every page view.
  try {
    var loc = window.location;
    if (loc.pathname === '/' && store && !store.getItem('vergo-gates')) {
      store.setItem('vergo-gates', '1');
      if (!loc.hash && !/[?&](event|guests|date|city|need)=/.test(loc.search)) document.documentElement.classList.add('gates-arrive');
    }
  } catch (e) { /* ignore */ }

  // The curtains part onto /book the first time a visit reaches it
  // (pages/css/book.css). Decided here for the same reason as the gates.
  try {
    if (window.location.pathname === '/book' && store && !store.getItem('vergo-curtains')) {
      store.setItem('vergo-curtains', '1');
      document.documentElement.classList.add('curtains-arrive');
    }
  } catch (e) { /* ignore */ }
})();
