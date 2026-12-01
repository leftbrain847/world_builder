/**
 * World Builder client. The game is a plain-JS module tree (engine/, lens/, web/) that runs entirely in the
 * browser with no network: friends, Play and the sprint demo all run the same code. Order matters: the markup
 * mounts first, then the CSP-safe style hook, then the game reads the DOM.
 */
import './markup';
import './csp-styles';
import '../../web/app.js';
