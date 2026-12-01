/**
 * ?palette=<name> on any public page tries an accent preset from
 * vergo-theme.css for the rest of the visit; ?palette=default clears it.
 * Loaded in <head> without defer so the page paints in the chosen colour.
 * The canonical tag never carries the parameter, so it is never indexed.
 */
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
})();
