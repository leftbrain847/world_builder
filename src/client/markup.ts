// The page's static markup, mounted into #app before the game script runs.
export const MARKUP = `
<div id="game">
  <header>
    <h1 class="disp">WORLD BUILDER</h1>
    <span id="clock">Mon, Mar 3, 1924 · 6:00 am</span>
    <div class="speeds" role="group" aria-label="Speed">
      <button data-s="0" aria-label="Pause">❚❚</button>
      <button data-s="1" class="on">1×</button>
      <button data-s="4">4×</button>
      <button data-s="16">16×</button>
    </div>
    <button id="panelbtn" class="on" aria-label="Show or hide the panel">Panel</button>
  </header>
  <main>
    <div id="mapwrap">
      <div id="street" class="streetlive" hidden><p class="streetwait" id="streetwait" hidden>Walking out to the street…</p></div>
      <div id="views" role="group" aria-label="Camera"><button data-v="city" class="on">City</button><button data-v="behind">Behind</button><button data-v="pov">Eyes</button><b id="streetname" hidden></b></div>
      <div id="zoom" hidden><button id="zin" aria-label="Zoom in">+</button><button id="zout" aria-label="Zoom out">−</button></div>
      <canvas id="map" aria-label="City map"></canvas>
      <div id="hint">Tap anyone to look inside. Hold and drag a person to drop them somewhere new.</div>
      <div id="toast" role="status"></div>
    </div>
    <aside>
      <button id="grip" aria-label="Show, hide or resize the panel" aria-expanded="false"><i></i></button>
      <nav>
        <button data-tab="paper" class="on">Paper</button>
        <button data-tab="people">People</button>
        <button data-tab="look">Look</button>
        <button data-tab="you">You</button>
        <button data-tab="hand">Hand</button>
      </nav>
      <div id="coach" hidden><span id="coachtxt"></span><button id="coachx" aria-label="Hide the guide">×</button></div>
      <div class="pane" id="pane"></div>
    </aside>
  </main>
</div>
<div id="modal" hidden><div class="card"></div></div>
<div id="intro" hidden>
  <div class="card">
    <h2 class="disp">Boomtown, 1924</h2>
    <p>A river city on the make. About sixty people live here, work, gossip, fall in love, grow old and raise children. None of them is the hero until you pick one.</p>
    <p>Tap anyone to see what they want, who they trust and what they remember. Hold and drag a person to drop them somewhere they shouldn't be, then watch what happens. They won't know it was you. They'll make up their own reasons.</p>
    <p>Or <b>take someone over</b>. Pick any nobody and play as them: walk them around, talk, lend, flirt, dig, make peace. Every skill (charisma, kindness, curiosity, grit, wits, hustle, faith, craft) levels up with use and branches into perks you choose. Let go and they carry on with everything you built.</p>
    <p class="muted">Everyone else levels up on their own. Every touch is kept in the Hand tab; take one back and the city replays without it.</p>
    <div class="tools"><button class="btn hand big w-auto" id="become">Become someone</button><button class="btn h46" id="go">Just watch</button></div>
  </div>
</div>
`;

const root = document.getElementById('app');
if (root) root.innerHTML = MARKUP;
