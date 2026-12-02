// The page's static markup, mounted into #app before the game script runs.
import { ic } from '../../web/icons.js';

const tab = (id: string, icon: string, label: string, on = false): string =>
  `<button data-tab="${id}"${on ? ' class="on" aria-current="page"' : ''}>${ic(icon)}<span>${label}</span></button>`;

export const MARKUP = `
<div id="game">
  <header>
    <h1 class="sr">World Builder</h1>
    <div id="clock" class="glass" role="timer" aria-live="off"><b id="clk-t">6:00 am</b><span id="clk-d">Mon, Mar 3 · 1924</span></div>
    <div class="speeds glass seg" role="group" aria-label="Speed">
      <button data-s="0" aria-label="Pause" aria-pressed="false">${ic('pause')}</button>
      <button data-s="0.5" aria-label="Half speed" aria-pressed="false">½×</button>
      <button data-s="1" class="on" aria-label="Normal speed" aria-pressed="true">1×</button>
      <button data-s="4" aria-label="Four times speed" aria-pressed="false">4×</button>
      <button data-s="16" aria-label="Sixteen times speed" aria-pressed="false">16×</button>
    </div>
    <button id="panelbtn" class="glass on" aria-label="Show or hide the panel" aria-expanded="true">${ic('panel')}</button>
  </header>
  <main>
    <div id="mapwrap">
      <div id="street" class="streetlive" hidden><p class="streetwait" id="streetwait" hidden><i class="spin" aria-hidden="true"></i>Heading down to the street</p></div>
      <div id="views" role="group" aria-label="Camera"><div class="glass seg"><button data-v="city" class="on" aria-pressed="true">${ic('city')}<span>City</span></button><button data-v="behind" aria-pressed="false">${ic('behind')}<span>Behind</span></button><button data-v="pov" aria-pressed="false">${ic('eye')}<span>Eyes</span></button><button data-v="explore" aria-pressed="false">${ic('pin')}<span>Explore</span></button></div><b id="streetname" class="glass" hidden></b></div>
      <small id="build" aria-label="Build version"></small>
      <button id="ctrlbtn" class="glass" aria-label="Control settings" hidden>⇄</button>
      <button id="wallsbtn" class="glass" aria-label="Walls: up" data-w="up" hidden>${ic('wallsup')}</button>
      <button id="cleanbtn" class="glass" aria-label="Clear the display" aria-pressed="false">${ic('eye')}</button>
      <div id="gait" class="glass seg" role="group" aria-label="Movement" hidden><button data-g="walk" class="on" aria-pressed="true">Walk</button><button data-g="run" aria-pressed="false">Run</button><button data-g="stop" aria-pressed="false">Stop</button></div>
      <div id="zbar" class="glass seg" role="group" aria-label="Zoom" hidden><button data-z="1" aria-label="Zoom in">${ic('plus')}</button><button data-z="-1" aria-label="Zoom out">${ic('minus')}</button></div>
      <button id="mmbtn" class="glass" aria-label="Map" aria-pressed="false" hidden>${ic('pin')}</button>
      <div id="lift" class="glass seg" role="group" aria-label="Height" hidden><button data-dir="1" aria-label="Rise">▲</button><button data-dir="-1" aria-label="Sink">▼</button></div>
      <div id="streetmenu" class="glass" role="dialog" aria-label="Choices" hidden></div>
      <div id="pad" role="group" aria-label="Driving" hidden><div class="glass seg"><button data-steer="-1" aria-label="Steer left">◀</button><button data-steer="1" aria-label="Steer right">▶</button></div><div class="glass seg pedals"><button data-t="1" aria-label="Go">▲</button><button data-t="-1" aria-label="Brake, then reverse">▼</button></div></div>
      <div id="zoom" class="glass" hidden><button id="zin" aria-label="Zoom in">${ic('plus')}</button><button id="zout" aria-label="Zoom out">${ic('minus')}</button></div>
      <canvas id="map" aria-label="City map"></canvas>
      <div id="hint" class="glass">Tap anyone · hold and drag to move them</div>
      <div id="coach" class="glass" role="status" hidden><span id="coachstep" class="step"></span><span id="coachtxt"></span><button id="coachx" aria-label="Hide the guide">${ic('x')}</button></div>
      <div id="toast" class="glass" role="status"></div>
    </div>
    <aside class="glass">
      <button id="grip" aria-label="Show, hide or resize the panel" aria-expanded="false"><i></i></button>
      <div class="pane" id="pane"></div>
      <nav aria-label="Panel">
        ${tab('paper', 'paper', 'Paper', true)}${tab('people', 'people', 'People')}${tab('look', 'look', 'Look')}${tab('you', 'you', 'You')}${tab('hand', 'hand', 'Hand')}
      </nav>
    </aside>
  </main>
</div>
<div id="modal" hidden role="dialog" aria-modal="true"><div class="card glass"></div></div>
<div id="intro" hidden role="dialog" aria-modal="true" aria-labelledby="introh">
  <div class="card glass">
    <p class="eyebrow">A river city · 1924</p>
    <h2 id="introh" class="mast-t">Boomtown</h2>
    <p class="lede">Sixty people live, work, gossip and fall in love. None of them is the hero until you pick one.</p>
    <ul class="feats">
      <li>${ic('look')}<span><b>Look inside</b>Tap anyone to see what they want and remember.</span></li>
      <li>${ic('hand')}<span><b>Nudge</b>Hold and drag someone somewhere new. They'll find their own reasons.</span></li>
      <li>${ic('you')}<span><b>Take over</b>Play as anyone. Skills grow with use; they keep it all when you let go.</span></li>
    </ul>
    <div class="tools col"><button class="btn pri big" id="become">${ic('play')}Become someone</button><button class="btn ghost big" id="go">Just watch</button></div>
  </div>
</div>
`;

const root = document.getElementById('app');
if (root) root.innerHTML = MARKUP;
