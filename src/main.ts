import * as THREE from "three";
import "./style.css";
import { route, transition, type Action, type Incident, type Region } from "./world";
import { checkpointDigest, checkpointSlot, prepareCandidateCheckpoint, readCheckpoint, regionAt, verifiedCheckpointSlot, type Checkpoint, type GameState, type Scenario } from "./checkpoint";
import { destinations, walkingRoute } from "./navigation";
import { createHarborAudio } from "./harbor-audio";
import { recoveryFor } from "./recovery-policy";
import { harborFloor, towerCore, towerStair, towerWall } from "./tower-geometry";
import { createHarborCrew } from "./harbor-crew";
import { createVillage, signboard, tiledSurface } from "./village";
import { attachAvatar } from "./avatar";
import { contracts, freshLedger, loadLedger, orders, stops, updateLedger, type Stop } from "./tide-ledger";

type Interaction = { id: string; label: string; position: THREE.Vector3; radius: number; action: () => void; visible?: () => boolean };

const root = document.querySelector<HTMLDivElement>("#app")!;
root.innerHTML = `
  <div class="game">
    <div id="viewport"></div>
    <div class="hud">
      <header class="brand"><h1>The City Unmoors</h1><p>FERRY DISTRICT · CHANNEL 06</p>
        <details class="display-settings"><summary>Display</summary>
          <label><input type="checkbox" id="bright-night"> Increase exposure</label>
          <label><input type="checkbox" id="reduced-motion"> Reduced motion</label>
          <label><input type="checkbox" id="low-graphics"> Low graphics</label>
          <label><input type="checkbox" id="harbor-sound" checked> Harbor sound</label>
          <label><input type="checkbox" id="frame-meter"> Frame meter</label>
          <output id="frame-rate" hidden></output>
        </details>
      </header>
      <section class="status"><div aria-live="polite"><div class="eyebrow">Delivery order</div><div class="objective" id="objective"></div><div class="inventory" id="inventory"></div></div>
        <details class="tide-ledger" id="tideLedger" hidden><summary id="tideTitle"></summary><div class="tide-body" id="tideBody" aria-live="polite"></div></details>
      </section>
      <div class="caption" id="caption"></div>
      <div class="bottom"><div class="controls"><b>↑ ↓ ← →</b> move · <b>SHIFT</b> run · <b>RIGHT DRAG</b> look<br><b>E</b> interact · <b>R</b> Kane radio</div><div class="interact" id="interact"></div><div class="location"><strong id="location"></strong><span id="routeState"></span></div></div>
    </div>
    <div class="scenario-drawer" id="scenarios" aria-label="Demo shifts"></div>
    <div class="toast" id="toast" role="status"></div>
    <section class="radio" id="radio" aria-label="Kane route radio" aria-modal="true">
      <div class="radio-panel">
        <div class="radio-head"><div><div class="eyebrow">Kane / Route integrity service</div><h2>Shift recovery channel</h2></div><button class="close" id="closeRadio" aria-label="Close Kane radio">×</button></div>
        <div class="diagnosis">
          <article class="readout"><h3>Current route</h3><div class="route-result" id="routeResult"></div><div class="small" id="routeDetails"></div></article>
          <article class="readout"><h3>Captured shift</h3><div class="small" id="snapshot"></div></article>
          <div class="pipeline" id="pipeline"></div>
          <div class="radio-actions" id="radioActions"></div>
        </div>
      </div>
    </section>
  </div>`;

const el = {
  viewport: document.querySelector<HTMLDivElement>("#viewport")!, objective: document.querySelector<HTMLDivElement>("#objective")!,
  inventory: document.querySelector<HTMLDivElement>("#inventory")!, interact: document.querySelector<HTMLDivElement>("#interact")!,
  caption: document.querySelector<HTMLDivElement>("#caption")!, location: document.querySelector<HTMLDivElement>("#location")!,
  routeState: document.querySelector<HTMLSpanElement>("#routeState")!, scenarios: document.querySelector<HTMLDivElement>("#scenarios")!,
  radio: document.querySelector<HTMLElement>("#radio")!, routeResult: document.querySelector<HTMLDivElement>("#routeResult")!,
  routeDetails: document.querySelector<HTMLDivElement>("#routeDetails")!, snapshot: document.querySelector<HTMLDivElement>("#snapshot")!,
  pipeline: document.querySelector<HTMLDivElement>("#pipeline")!, radioActions: document.querySelector<HTMLDivElement>("#radioActions")!,
  toast: document.querySelector<HTMLDivElement>("#toast")!, closeRadio: document.querySelector<HTMLButtonElement>("#closeRadio")!
};

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbdd0d0); scene.fog = new THREE.FogExp2(0xc3cabc, .0062);
const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.08, 350);
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.2)); renderer.setSize(innerWidth, innerHeight); renderer.shadowMap.enabled = true;
renderer.shadowMap.autoUpdate=false;
renderer.shadowMap.needsUpdate=true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
el.viewport.appendChild(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xe3f0ff, 0x96917a, 1.75));
const sun = new THREE.DirectionalLight(0xffead1, 2.55);
sun.position.set(-26,37,22);sun.castShadow=true;sun.shadow.mapSize.set(1536,1536);
sun.shadow.camera.left=-38;sun.shadow.camera.right=38;sun.shadow.camera.top=32;sun.shadow.camera.bottom=-32;
sun.shadow.camera.far=100;sun.shadow.bias=-.00035;sun.shadow.normalBias=.022;sun.shadow.radius=2;scene.add(sun);

const material = (color: number, roughness=.82, metalness=.08) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const steel = material(0x79867d,.52,.38),wetWood=material(0xca9e6b,.82,.05),concrete=material(0xd5c4a6,.94);
const yellow=material(0xc99249,.65,.26),dark=material(0x384342,.77,.22),green=material(0x329d69,.5,.16);
const canvasMats=[0xb46942,0x619089,0xbca373,0xa47059].map(color=>material(color,1,.01));
concrete.map=tiledSurface("paving",12,7);wetWood.map=tiledSurface("wood",2,2);steel.map=tiledSurface("metal",2,2);
const world = new THREE.Group(); scene.add(world);
function box(name:string, size:[number,number,number], pos:[number,number,number], mat:THREE.Material, parent:THREE.Object3D=world) { const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),mat); mesh.name=name; mesh.position.set(...pos); mesh.castShadow=true; mesh.receiveShadow=true; parent.add(mesh); return mesh; }
function pointLight(color:number,intensity:number,pos:[number,number,number],distance=18,parent:THREE.Object3D=world){const l=new THREE.PointLight(color,intensity,distance,2);l.position.set(...pos);l.castShadow=false;parent.add(l);return l;}

// Animated water shader
const waterMat = new THREE.ShaderMaterial({
  uniforms:{time:{value:0},signOn:{value:1},marketOffset:{value:0}},
  vertexShader:`
    uniform float time; varying vec3 w;
    void main() {
      vec3 p=position;
      p.z+=sin(p.x*.18+time)*.12+sin(p.y*.27-time*.7)*.08;
      w=p;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
    }`,
  fragmentShader:`
    varying vec3 w; uniform float time; uniform float signOn; uniform float marketOffset;
    float reflection(float x, float y, float width) {
      float broken=.52+.48*sin(w.y*8.4+sin(w.x*4.1)+time*2.);
      return exp(-abs(w.x-x+sin(w.y*1.9-time)*.48)*width)
        *exp(-abs(w.y-y)*.16)*broken;
    }
    void main() {
      float ripple=.5+.5*sin((w.x+w.y)*.33+time);
      float surface=sin(w.y*3.6+sin(w.x*.95+time*.52)+time*.78)
        +.52*sin(w.x*4.6+w.y*5.5-time*1.2)+.18*sin(w.x*19.1+w.y*11.5+time*2.);
      float sunlight=pow(clamp((surface+.7)*.38,0.,1.),8.)*.43;
      float distanceFade=smoothstep(17.,130.,length(w.xy));
      vec3 color=mix(vec3(.20,.42,.43),vec3(.36,.57,.58),ripple*.45+surface*.035);
      color+=vec3(.76,.83,.72)*sunlight;
      color+=vec3(.09,.14,.07)*reflection(-20.+marketOffset,-3.,.55);
      color+=vec3(.012,.12,.067)*reflection(16.8,4.,1.25)*signOn;
      color=mix(color,vec3(.57,.68,.66),distanceFade*.67);
      gl_FragColor=vec4(color,1.);
    }`,
});
const water=new THREE.Mesh(new THREE.PlaneGeometry(260,260,44,44),waterMat); water.rotation.x=-Math.PI/2; water.position.y=-1.2; scene.add(water);

// Fixed quay and dispatch
box("quay",[34,1.2,18],[3,-.45,2],concrete); box("dispatch",[5.8,4.15,3.8],[-9,2.25,8.8],material(0xd8bc91)); box("dispatch-roof",[6.4,.25,4.4],[-9,4.43,8.8],material(0x7e5441,.76,.14));
box("dispatch-awning",[6.25,.13,.8],[-9,2.87,6.61],dark);
box("dispatch-door",[1.1,2.21,.09],[-7.7,1.29,6.85],dark);
for(const x of [-10.8,-9.3])box("dispatch-window",[1.16,1.07,.10],[x,2.04,6.84],material(0x71928e,.28,.1));
const dispatchSign=signboard("HARBOR OFFICE","FERRY SERVICE  /  DISPATCH",4.1);
dispatchSign.position.set(-9,3.44,6.80);dispatchSign.rotation.y=Math.PI;world.add(dispatchSign);
for(let i=0;i<7;i++){box("rail",[.12,1.15,2.2],[-12+i*4.2,.7,-7.3],steel);}
pointLight(0xffd28c,12,[-4,4.3,3.2],16); pointLight(0xcdefff,18,[6,7,3],28);

// Market raft that visibly departs
const market = new THREE.Group(); market.name="market"; world.add(market);
box("market-pontoon",[19,1.2,20],[-20,-.5,1],steel,market);
const stallBulb=new THREE.MeshBasicMaterial({color:0xffcf85});
for(let i=0;i<9;i++){
  const x=-27+(i%3)*6.6,z=-5+Math.floor(i/3)*6;
  for(const offset of [-1.97,1.97])for(const depth of [-1.51,1.51])box("stall-post",[.12,2.65,.12],[x+offset,1.48,z+depth],wetWood,market);
  box("stall-counter",[4.23,.17,.72],[x,1.07,z+1.24],wetWood,market);
  box("stall-backboard",[4.2,.77,.16],[x,.57,z-1.48],wetWood,market);
  const canopy=box("canopy",[4.8,.11,3.93],[x,2.8,z],canvasMats[i%canvasMats.length],market);canopy.rotation.x=-.10;
  for(let tray=0;tray<4;tray++)box("market-tray",[.62,.10,.43],[x-1.29+tray*.83,1.22,z+1.24],canvasMats[(i+tray+2)%canvasMats.length],market);
  const bulb=box("stall-bulb",[.32,.15,.18],[x,2.66,z+1.88],stallBulb,market);bulb.castShadow=false;
  if(i%3===1)pointLight(0xffb75f,13,[x,3.05,z+1.6],12,market);
}
for(let i=0;i<18;i++) box("crate",[.7,.7,.7],[-27+(i%6)*1.05,-.05,-7+Math.floor(i/6)*1.1],material(0x6f5638),market);
const gangway=box("gangway",[8,.35,2.2],[-7.5,.25,1],yellow); gangway.geometry.translate(-4,0,0);

// Open depot apron with a returns cage and document window.
const depotWall=material(0xb2b7a6);
box("depot-roof",[11.5,.35,8],[6,4.7,-5],depotWall);
box("depot-back",[11,4.6,.25],[6,2.4,-9],depotWall);
box("depot-end",[.25,4.6,7.8],[11.4,2.4,-5],depotWall);
for(const z of [-8.8,-1.1])box("depot-column",[.24,4.6,.24],[.62,2.4,z],steel);
box("depot-counter",[3.5,.17,.95],[7,1.05,-7.55],wetWood);
box("depot-sign",[7,.52,.25],[6,4.45,-.96],yellow);
for(let i=0;i<17;i++)box("cage-bar",[.05,2.85,.06],[1.5+i*.2,1.58,-8.19],steel);
for(let i=0;i<6;i++)box("cage-mesh",[3.3,.045,.06],[3.1,.38+i*.44,-8.19],steel);
for(const y of [.62,1.17,1.72])box("bonded-shelf",[3.35,.09,.58],[3.1,y,-8.52],steel);
const depotShutter=box("depot-shutter",[2.95,1.4,.12],[7,2.2,-7.83],steel);
box("lift",[4,.23,3.3],[10,.31,-.2],steel);
for(const x of [8,12])for(const z of [-1.45,1.1]){
  box("lift-post",[.18,4.6,.2],[x,2.42,z],dark);
  box("lift-bumper",[.22,.72,.24],[x,.55,z],yellow);
}
for(const z of [-1.45,1.1])box("lift-gantry",[4.25,.3,.21],[10,4.65,z],yellow);
box("lift-overhead",[1.68,.22,1.55],[10,4.63,-.15],dark);
for(const x of [8.55,11.45])box("lift-guide",[.044,3.95,.048],[x,2.65,-.72],steel);
const liftSign=signboard("CARGO LIFT","MAX LOAD  450 KG",1.95);
liftSign.position.set(10,4.43,1.23);world.add(liftSign);
pointLight(0xdcecff,24,[6,8,-2],30);

// Tower with green sign, exterior stair and radio deck
box("tower-base",[11,1.2,12],[20.5,-.4,-3],concrete);
const coreWidth=towerCore.right-towerCore.left, coreDepth=towerCore.front-towerCore.back;
const coreX=(towerCore.left+towerCore.right)/2, coreZ=(towerCore.front+towerCore.back)/2;
box("tower",[coreWidth,19,coreDepth],[coreX,9.5,coreZ],material(0xcec7aa));
const towerGlass=material(0x759d9f,.25,.29),towerTrim=material(0x4b605b,.72,.12);
for(let y=2;y<18;y+=3){
  box("ribbon-window",[coreWidth-.65,1.38,.12],[coreX,y,towerCore.front+.08],towerTrim);
  box("ribbon-glass",[coreWidth-.85,1.15,.14],[coreX,y,towerCore.front+.12],towerGlass);
  for(const x of [coreX-1.3,coreX,coreX+1.3])box("window-mullion",[.07,1.25,.16],[x,y,towerCore.front+.2],towerTrim);
  box("floor-band",[coreWidth+.24,.17,coreDepth+.28],[coreX,y+1,towerCore.back+coreDepth*.5],towerTrim);
}
const stairDepth=(towerStair.front-towerStair.back)/towerStair.steps;
for(let step=1;step<=towerStair.steps;step++){
  const deckHeight=.2+towerStair.rise*step/towerStair.steps;
  const z=towerStair.front-stairDepth*(step-.5);
  box("tread",[towerStair.width,.16,stairDepth+.03],[towerStair.x,deckHeight-.08,z],steel);
  if(step%3===0){
    for(const side of [-1,1])box("rail-post",[.08,1.04,.08],[towerStair.x+side*towerStair.width/2,deckHeight+.5,z],yellow);
  }
}
const railPitch=Math.atan2(towerStair.rise,towerStair.front-towerStair.back);
for(const side of [-1,1]){
  const rail=box("stair-handrail",[.08,.08,Math.hypot(towerStair.rise,towerStair.front-towerStair.back)],[towerStair.x+side*towerStair.width/2,1.25+towerStair.rise/2,(towerStair.back+towerStair.front)/2],yellow);
  rail.rotation.x=railPitch;
}
box("radio-deck",[10.8,.28,2.8],[20.4,.06+towerStair.rise,-7.6],steel);
box("radio-deck-rail",[10.8,.14,.13],[20.4,1.28+towerStair.rise,-8.95],yellow);
box("tower-sign-housing",[3,.65,.13],[coreX,7.48,towerCore.front+.15],dark);
const sign=signboard("SIGNAL TOWER","COASTAL RADIO  /  06",2.92);
sign.position.set(coreX,7.48,towerCore.front+.235);world.add(sign);
const greenTrim=box("tower-signal-light",[2.72,.046,.08],[coreX,7.82,towerCore.front+.24],new THREE.MeshBasicMaterial({color:0x57f58a}));
const signLight=pointLight(0x35e6a1,16,[coreX,7.62,towerCore.front+.5],13);
const deskLamp=pointLight(0xffce85,4,[19.5,1.7+towerStair.rise,-7.6],5);
box("console",[1.82,1.1,.74],[19.5,.56+towerStair.rise,-7.86],dark);
box("console-control-panel",[1.89,.12,.8],[19.5,1.11+towerStair.rise,-7.84],steel);
const consoleGlass=material(0x284743,.32,.14);
box("console-display",[.62,.27,.11],[19.48,1.31+towerStair.rise,-8.12],consoleGlass);
const deskLed=new THREE.MeshBasicMaterial({color:0x75da9d});const led=box("console-status",[.14,.035,.06],[19.22,1.18+towerStair.rise,-7.69],deskLed);
for(let dial=0;dial<5;dial++)box("console-dial",[.052,.05,.048],[19.36+dial*.107,1.19+towerStair.rise,-7.64],dark);
box("antenna",[.25,9,.25],[21,23,-3],steel); box("antenna",[5,.18,.18],[21,25,-3],steel);

createVillage(world,market);
new THREE.TextureLoader().load(new URL("./assets/lagoon-shore.jpg",import.meta.url).href,texture=>{
  texture.colorSpace=THREE.SRGBColorSpace;
  const horizon=new THREE.Mesh(new THREE.SphereGeometry(183,48,24),new THREE.ShaderMaterial({
    uniforms:{shore:{value:texture}},side:THREE.BackSide,depthWrite:false,toneMapped:false,
    vertexShader:`
      varying vec3 direction;
      void main() { direction=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader:`
      uniform sampler2D shore;
      varying vec3 direction;
      void main(){
        vec3 ray=normalize(direction);
        float turn=atan(ray.z,ray.x)*.15915494+.5;
        float u=1.-abs(mod(turn*4.+.48,2.)-1.);
        float v=clamp(.195+asin(ray.y)*1.14,.002,.997);
        gl_FragColor=texture2D(shore,vec2(u,v));
        #include <colorspace_fragment>
      }`,
  }));
  horizon.renderOrder=-10;
  scene.add(horizon);
});

// Courier
const player=new THREE.Group();
const courier=new THREE.Group();player.add(courier);
const poseCourier=attachAvatar(courier,"courier",{pack:true,onReady:()=>{renderer.shadowMap.needsUpdate=true;}});
scene.add(player);
const footShadow=new THREE.Mesh(new THREE.CircleGeometry(.5,16),new THREE.MeshBasicMaterial({
  color:0x040c0e,transparent:true,opacity:.36,depthWrite:false,
}));
footShadow.rotation.x=-Math.PI/2;footShadow.scale.y=.68;scene.add(footShadow);
const crew=createHarborCrew(world,market);
const sealedCase=new THREE.Group();
const sealMaterial=material(0xe3ac58,.35,.32);
box("recording-case",[.52,.28,.34],[0,.145,0],dark,sealedCase);
box("recording-seal",[.09,.025,.31],[.12,.295,0],sealMaterial,sealedCase);
box("recording-latch",[.12,.09,.03],[0,.17,.185],steel,sealedCase);
world.add(sealedCase);

const brightNight=document.querySelector<HTMLInputElement>("#bright-night")!;
const reducedMotion=document.querySelector<HTMLInputElement>("#reduced-motion")!;
const lowGraphics=document.querySelector<HTMLInputElement>("#low-graphics")!;
const harborSound=document.querySelector<HTMLInputElement>("#harbor-sound")!;
const frameMeter=document.querySelector<HTMLInputElement>("#frame-meter")!;
const frameRate=document.querySelector<HTMLOutputElement>("#frame-rate")!;
const harborAudio=createHarborAudio();
addEventListener("pointerdown",harborAudio.unlock,{passive:true});
addEventListener("keydown",harborAudio.unlock,{passive:true});
harborSound.onchange=()=>harborAudio.setEnabled(harborSound.checked);
frameMeter.onchange=()=>{frameRate.hidden=!frameMeter.checked;frameRate.value="Measuring…";};
reducedMotion.checked=matchMedia("(prefers-reduced-motion: reduce)").matches;
function applyDisplaySettings(){
  renderer.toneMappingExposure=brightNight.checked?1.25:.94;
  renderer.shadowMap.enabled=!lowGraphics.checked;
  renderer.shadowMap.needsUpdate=true;
  renderer.setPixelRatio(lowGraphics.checked ? .66 : Math.min(devicePixelRatio,1.2));
}
for(const input of [brightNight,reducedMotion,lowGraphics])input.onchange=applyDisplaySettings;
applyDisplaySettings();

const baseState = ():GameState => ({scenario:"clean",holder:"player",cell:"charged",gangway:"open",skiff:"away",towerPower:"off",signLit:true,receipt:"none",clerk:"on",broadcast:false,incident:null,repairStage:"idle",repaired:false,recovery:null,actionLog:["Shift opened","Pilot recording 06 collected","Portable cell collected"]});
let state=baseState(), nearest:Interaction|null=null, captionTimer=0, radioOpen=false, pipelineTimer:number|undefined;
const keys=new Set<string>();
const spawn:Record<Scenario,THREE.Vector3>={clean:new THREE.Vector3(-3,.2,7),crossing:new THREE.Vector3(-28,.2,3),power:new THREE.Vector3(20,harborFloor(20,-7),-7),custody:new THREE.Vector3(4,.2,-6.7)};
function currentRegion():Region{ return regionAt(player.position.x); }
let routeResult: ReturnType<typeof route>;
let repairGeneration = 0;
const localPreview = location.origin === "http://127.0.0.1:4173";
const worker = "http://127.0.0.1:8787";
declare const __HARBOR_CANDIDATE__: { incident: Incident; action: Action; checkpoint: string };
const candidatePolicy = typeof __HARBOR_CANDIDATE__ === "undefined" ? null : __HARBOR_CANDIDATE__;
const candidatePreview = !!candidatePolicy && location.origin === "http://127.0.0.1:4174";
const inVerifiedSlot=localPreview&&new URLSearchParams(location.search).get("shift")==="verified";
const activeSlot=inVerifiedSlot?verifiedCheckpointSlot:checkpointSlot;
let verifiedSourceJob:string|undefined;
const replayParams = new URLSearchParams(location.hash.slice(1));
const replay = (localPreview||candidatePreview) && replayParams.has("replay");
const phase = replayParams.get("rehearsal");
const rehearsal = candidatePreview && replay && (phase==="recovery"||phase==="restriction");
const rehearsalSlot = "city-unmoors-rehearsal";
const ledgerPanel=document.querySelector<HTMLDetailsElement>("#tideLedger")!;
const ledgerTitle=document.querySelector<HTMLElement>("#tideTitle")!;
const ledgerBody=document.querySelector<HTMLDivElement>("#tideBody")!;
const ledgerEnabled=!replay&&!candidatePreview;
let ledger=ledgerEnabled?loadLedger({getItem:key=>localStorage.getItem(key)}):freshLedger();
ledgerPanel.hidden=!ledgerEnabled;
const navigation = document.createElement("nav");
navigation.className="harbor-walk";
navigation.setAttribute("aria-label","Walk to a harbor landmark");
const walkButtons=destinations.map(destination=>{
  const button=document.createElement("button");
  button.textContent=`Walk to ${destination}`;
  button.onclick=()=>{
    walkQueue=walkingRoute(state,[player.position.x,player.position.z],destination)??[];
    velocity.set(0,0,0);
  };
  navigation.append(button);
  return button;
});
el.scenarios.before(navigation);
let walkQueue: [number,number][] = [];
let departureTime:number|null=null;
const raisedGangway=Math.PI*.42;
let workerMessage = "";
type RadioJob = {
  id?:string; digest:string; build?:string; candidateBuild?:string; run?:string; status:string; phase?:string;
  baselineConfirmed?:boolean;
  checks?:{phase:string;status:string}[];
  diagnostic?:{phase:string;check:string;expected?:string;observed?:string};
};
let radioJob:RadioJob|null=null;
let reportedCheckpoint:Checkpoint|null=null;
let reportId:string|undefined;
let approvedCheckpoint: Checkpoint | null = null;
let liveChecking=false;
let interruptedCheckpoint:Checkpoint|null=null;
const reportSlot=activeSlot+"-repair-report";

function rememberedReport(){
  try{
    const entry=JSON.parse(localStorage.getItem(reportSlot)||"null");
    const checkpoint=readCheckpoint(entry?.checkpoint);
    if(checkpoint&&typeof entry.id==="string"&&/^[a-f0-9-]{36}$/.test(entry.id))return {id:entry.id,checkpoint};
  }catch{/* An unavailable or invalid report can be submitted again. */}
  return null;
}
function rememberReport(report:{id:string;checkpoint:Checkpoint}|null){
  try{
    if(report)localStorage.setItem(reportSlot,JSON.stringify(report));
    else localStorage.removeItem(reportSlot);
  }catch{/* The current browser session can still follow the job. */}
}

function showCaption(text:string){el.caption.textContent=text;el.caption.classList.add("visible");captionTimer=4;}
function toast(text:string){el.toast.textContent=text;el.toast.classList.add("show");setTimeout(()=>el.toast.classList.remove("show"),2200);}
function captureShift():Checkpoint {
  return {
    version:1,build:"HARBOR-0.1",seed:6,state,position:player.position.toArray(),facing:player.rotation.y,
    ...(verifiedSourceJob?{recoveryJob:verifiedSourceJob}:{}),
  };
}
function saveShift(){
  if(replay){
    if(rehearsal)sessionStorage.setItem(rehearsalSlot,JSON.stringify({url:location.hash,checkpoint:captureShift()}));
    return;
  }
  try { localStorage.setItem(activeSlot,JSON.stringify(captureShift())); }
  catch { toast("Browser storage is unavailable. This shift is in memory."); }
}
function commit(label:string, mutate:()=>void){mutate();state.actionLog.push(label);diagnose();saveShift();renderUI();}
function diagnose(){
  routeResult=route(state,currentRegion(),state.recovery);
  state.incident=null;
  if(routeResult.status!=="exhausted")return;
  if(state.gangway==="raised"&&currentRegion()==="market"&&state.skiff==="away")state.incident="crossing";
  else if(state.holder==="cage"&&state.clerk==="off")state.incident="custody";
  else if(state.cell==="spent"&&state.towerPower==="off")state.incident="power";
  if(state.incident&&state.incident!==state.recovery){state.repaired=false;state.repairStage="idle";}
}
function setScenario(s:Scenario){
  repairGeneration++;workerMessage="";approvedCheckpoint=null;walkQueue=[];departureTime=null;clearTimeout(pipelineTimer);velocity.set(0,0,0);
  player.rotation.y=2.55;cameraYaw=player.rotation.y;cameraReady=false;
  liveChecking=false;interruptedCheckpoint=null;radioJob=null;reportedCheckpoint=null;reportId=undefined;
  verifiedSourceJob=undefined;
  if(localPreview&&!replay)rememberReport(null);
  state=baseState();state.scenario=s;player.position.copy(spawn[s]);market.position.set(0,0,0);gangway.rotation.z=0;sign.visible=true;
  if(s==="crossing"){state.gangway="raised";market.position.x=-8;gangway.rotation.z=Math.PI*.42;state.actionLog.push("Final ferry released from market side","Market unmoored","All passenger crossings withdrawn");}
  if(s==="power"){state.cell="spent";state.actionLog.push("Cargo lift powered with portable cell","Tower console found without charge");}
  if(s==="custody"){state.holder="cage";state.receipt="valid";state.clerk="off";state.actionLog.push("Recording entrusted to freight courier","Destination amended after dispatch","Recording diverted to bonded return","Depot closed");}
  syncHarbor();diagnose();saveShift();renderUI();showCaption(s==="clean"?"The harbor office cleared you to deliver pilot recording 06.":s==="crossing"?"[GANGWAY MOTOR STRAINS] The market slips away from the fixed quay.":s==="power"?"The lift reaches the tower. Behind you, the portable cell dies with a dry click.":"The numbered recording sits beyond the mesh. The depot chair is empty.");
}

function restoreSavedShift(){
  try {
    const raw=replay?replayParams.get("replay"):localStorage.getItem(activeSlot);
    const persisted=rehearsal?JSON.parse(sessionStorage.getItem(rehearsalSlot)||"null"):null;
    let saved=readCheckpoint(persisted?.url===location.hash?persisted.checkpoint:JSON.parse(raw||"null"));
    if(saved&&rehearsal&&candidatePolicy&&persisted?.url!==location.hash){
      saved=recoveryFor(saved.state.incident??"")===candidatePolicy.action
        ?prepareCandidateCheckpoint(saved,candidatePolicy,phase)
        :null;
    }
    if(!saved)return false;
    state=saved.state;
    verifiedSourceJob=inVerifiedSlot&&!replay?saved.recoveryJob:undefined;
    player.position.fromArray(saved.position);
    if(!replay&&!inVerifiedSlot)player.position.y=harborFloor(player.position.x,player.position.z);
    player.rotation.y=saved.facing;
    cameraYaw=saved.state.actionLog.length<=3&&saved.facing===0?2.55:saved.facing;
    cameraReady=false;
    syncHarbor();
    diagnose();renderUI();showCaption(`Shift ${snapshotHash().toUpperCase()} restored from the last saved action.`);return true;
  } catch { return false; }
}

const skiff=new THREE.Group();
skiff.name="freight-skiff";
const skiffHull=box("skiff-hull",[4.2,.48,1.55],[0,0,0],steel,skiff);
skiffHull.geometry.translate(.1,0,0);
for(const side of [-1,1])box("skiff-gunwale",[4.08,.13,.12],[.1,.3,side*.75],yellow,skiff);
for(const x of [-1.1,.35,1.55])box("skiff-seat",[.24,.14,1.36],[x,.25,0],wetWood,skiff);
box("skiff-engine",[.46,.54,.35],[-2.2,.18,0],dark,skiff);
box("skiff-lamp",[.15,.15,.15],[2.08,.6,0],new THREE.MeshBasicMaterial({color:0xffefc4}),skiff);
pointLight(0xffe1a3,3,[2.08,.65,0],6,skiff);
world.add(skiff);
skiff.position.set(-23.1,-.5,-9.65);
skiff.visible = false;
function harborAction(id:Action,label:string,x:number,z:number,caption?:string):Interaction {
  const position=new THREE.Vector3(x,harborFloor(x,z),z);
  const radius=3;
  return {
    id,label,position,radius,
    visible:()=>!!transition(state,currentRegion(),id,state.recovery),
    action:()=>{
      const result=transition(state,currentRegion(),id,state.recovery);
      if(!result||player.position.distanceTo(position)>=radius)return;
      harborAudio.play(id,(position.x-player.position.x)/4);
      commit(label,()=>{
        Object.assign(state,result.world);
        if(id==="departure"){
          player.position.x-=8;
          walkQueue=[];velocity.set(0,0,0);
        }
        if(id==="lift")player.position.set(20,harborFloor(20,-7),-7);
        if(id==="board")player.position.set(4,.2,-2);
        syncHarbor();
        if(id==="departure"&&!reducedMotion.checked)departureTime=0;
        if(caption)showCaption(caption);
      });
    },
  };
}
function syncHarbor(){
  market.position.x=state.gangway==="raised"?-8:0;
  gangway.rotation.z=state.gangway==="raised"?raisedGangway:0;
  courier.position.set(0,0,0);
  sign.visible=state.signLit;
  greenTrim.visible=state.signLit;
  signLight.visible=state.signLit;
  deskLamp.visible=state.towerPower!=="off";
  led.visible=deskLamp.visible;
  skiff.visible=state.skiff==="docked";
  depotShutter.visible=state.clerk==="off";
  harborAudio.setStranded(state.gangway==="raised"&&currentRegion()==="market");
  renderer.shadowMap.needsUpdate=true;
}
const interactions:Interaction[]=[
  harborAction("departure","Authorize final departure",-20,7,"[DEPARTURE BELL, THEN ENGINE] The market leaves the fixed quay."),
  harborAction("lift","Power cargo lift with cell",10,0,"[LIFT RELAY CLACKS] The portable cell has no charge left."),
  harborAction("handoff","Entrust recording to freight courier",4,-7),
  harborAction("amend","Amend destination after dispatch",7,-7,"[METAL SHUTTER FALLS] Recording 06 has entered bonded return."),
  harborAction("collect","Collect recording from freight courier",1,-7),
  harborAction("power","Install portable cell in radio desk",19,-7),
  harborAction("broadcast","Insert recording and broadcast channel order",19,-7,"[DISTANT HORN, TWO LONG BLASTS] PILOT: Channel order received. Outer barges are turning in."),
  harborAction("bell","Ring freight bell for off-duty skiff",-26,-7,"[FREIGHT BELL, THEN SKIFF HORN] A single white lamp turns in the fog."),
  harborAction("board","Board the freight skiff",-24,-8),
  harborAction("reroute","Reroute green sign circuit to radio desk",17.8,-6.8,"[RELAYS CLOSE IN SEQUENCE] The green sign dies. The radio desk wakes."),
  harborAction("watchkeeper","Present matching receipt to night watchkeeper",3,-9,"The seal number matches. The watchkeeper slides recording 06 through the night hatch."),
];

const dispatchLedger=new THREE.Vector3(-3,.2,7);
const villageCargo=box("village cargo",[.25,.26,.31],[-.32,.94,.11],wetWood,courier);
villageCargo.visible=false;
const ledgerStops=Object.keys(stops) as Stop[];
const ledgerPositions=new Map(ledgerStops.map(stop=>{
  const {x,z}=stops[stop];
  return [stop,new THREE.Vector3(x,harborFloor(x,z),z)] as const;
}));
const ledgerMarkers=new Map(ledgerStops.map(stop=>{
  const {x,z}=stops[stop];
  const marker=new THREE.Mesh(new THREE.OctahedronGeometry(.12),new THREE.MeshBasicMaterial({color:0xe9b46a}));
  marker.position.set(x,harborFloor(x,z)+2.2,z);
  marker.visible=false;
  (stop==="market"?market:world).add(marker);
  return [stop,marker] as const;
}));

function refreshLedger(){
  if(!ledgerEnabled)return;
  ledgerTitle.textContent=`Harbor ledger · Tide ${ledger.tide}`;
  const selected=ledger.selected&&contracts[ledger.selected];
  const cards=orders(ledger).map(id=>{
    const contract=contracts[id];
    const card=document.createElement("article");
    const title=document.createElement("strong");
    const detail=document.createElement("p");
    title.textContent=ledger.seen.includes(id)?contract.title:`Request at ${stops[contract.to].name}`;
    detail.textContent=ledger.seen.includes(id)?contract.lead:"Ask in person to find out what is needed.";
    card.append(title,detail);
    return card;
  });
  const instruction=document.createElement("p");
  instruction.textContent=ledger.stage==="open"?"The launch has room for one village shipment per tide. Hear both requests or take the first one you find."
    :ledger.stage==="collect"&&selected?`Collect the cargo at ${stops[selected.from].name}.`
    :ledger.stage==="carry"&&selected?`Deliver the cargo to ${stops[selected.to].name}.`
    :"Return to Dispatch Landing to close the tide and open the next one.";
  ledgerBody.replaceChildren(instruction,...(ledger.stage==="open"?cards:[]));
  const previous=ledger.history.at(-1);
  if(previous){
    const result=document.createElement("p");
    result.className="tide-result";
    result.textContent=`Tide ${previous.tide} · ${previous.outcome}`;
    ledgerBody.append(result);
  }
  villageCargo.visible=state.scenario==="clean"&&ledger.stage==="carry";
  for(const [stop,marker] of ledgerMarkers){
    marker.visible=state.scenario==="clean"&&(ledger.stage==="open"?orders(ledger).some(id=>contracts[id].to===stop)
      :ledger.stage==="collect"?selected&&selected.from===stop||false
      :ledger.stage==="carry"?selected&&selected.to===stop||false:false);
    marker.material.color.setHex(ledger.stage==="open"?0xe9b46a:0xa6e9a1);
  }
}

function ledgerActions():Interaction[]{
  const actions:Interaction[]=[];
  if(!ledgerEnabled||state.scenario!=="clean")return actions;
  const add=(id:string,label:string,position:THREE.Vector3,event:Parameters<typeof updateLedger>[1],caption:string)=>{
    actions.push({id,label,position,radius:2.65,action:()=>{
      if(player.position.distanceTo(position)>=2.65)return;
      const next=updateLedger(ledger,event);
      if(!next)return;
      ledger=next;
      try{localStorage.setItem("city-unmoors-tide-ledger",JSON.stringify(ledger));}
      catch{toast("The tide ledger is available in this session only.");}
      ledgerPanel.open=true;
      refreshLedger();
      showCaption(caption);
    }});
  };
  for(const id of orders(ledger)){
    const contract=contracts[id];
    const stop=ledger.stage==="collect"?contract.from:contract.to;
    const position=ledgerPositions.get(stop)!;
    const site=stops[stop];
    position.x=site.x+(stop==="market"?market.position.x:0);
    if(ledger.stage==="open"){
      if(ledger.seen.includes(id))add(id,`Reserve cargo space: ${contract.title}`,position,{type:"choose",id,stop},"Cargo space reserved for this tide.");
      else add(id,`Ask about ${contract.title.toLowerCase()}`,position,{type:"hear",id,stop},contract.lead);
    }else if(ledger.selected===id&&ledger.stage==="collect"){
      add(id,`Collect cargo: ${contract.title}`,position,{type:"collect",id,stop},"Cargo collected. Head to the recipient.");
    }else if(ledger.selected===id&&ledger.stage==="carry"){
      add(id,`Deliver cargo: ${contract.title}`,position,{type:"deliver",id,stop},contract.outcome);
    }
  }
  if(ledger.stage==="delivered")add("close-tide","Close tide and open the next",dispatchLedger,{type:"close"},"The next tide is open. Check the harbor ledger.");
  else if(ledgerPanel.open||ledger.stage!=="open")add("release-tide","Release this tide’s cargo space",dispatchLedger,{type:"release"},"The launch departed. The next tide is open.");
  return actions;
}

function locationName(){const x=player.position.x,z=player.position.z;if(x<-13)return "Ferry Market";if(x>15)return "Signal Tower";if(z>11)return "Village Promenade";if(z<-3)return "Bonded Freight Quay";return "Dispatch Landing";}
function renderUI(){
  el.objective.textContent=state.broadcast?"Shift complete. The outer barges have their safe channel.":"Deliver pilot recording 06 to the signal tower.";
  const recording={player:"RECORDING 06",courier:"RECORDING 06 WITH COURIER",cage:"RECORDING 06 IN RETURN",tower:"RECORDING 06 DELIVERED"};
  el.inventory.innerHTML=`<span class="chip ${state.holder==="player"?"live":""}">${recording[state.holder]}</span><span class="chip ${state.cell==="charged"?"live":""}">CELL ${state.cell.toUpperCase()}</span>${state.receipt!=="none"?`<span class="chip ${state.receipt==="valid"?"live":""}">CLAIM ${state.receipt==="valid"?"7A-06":"7A-11"}</span>`:""}`;
  el.location.textContent=locationName(); el.routeState.textContent=state.broadcast?"Delivery complete":state.incident?"Route blocked":"Delivery in progress";
  el.scenarios.innerHTML=replay?"":(["clean","crossing","power","custody"] as Scenario[]).map(s=>`<button class="scenario-btn ${state.scenario===s?"current":""}" data-scenario="${s}">${s==="clean"?"Fresh shift":s==="crossing"?"Incident 01 · crossing":s==="power"?"Incident 02 · power":"Incident 03 · custody"}</button>`).join("");
  el.scenarios.querySelectorAll<HTMLButtonElement>("button").forEach(b=>b.onclick=()=>setScenario(b.dataset.scenario as Scenario));
  if(localPreview&&!replay){
    try {
      if(inVerifiedSlot||localStorage.getItem(verifiedCheckpointSlot)){
        const switchSlot=document.createElement("a");
        switchSlot.className="scenario-btn";
        switchSlot.href=inVerifiedSlot?"/":"/?shift=verified";
        switchSlot.textContent=inVerifiedSlot?"Open original shift":"Open verified shift";
        el.scenarios.append(switchSlot);
      }
    }catch{/* Browser storage can be disabled. */}
  }
  renderRadio();
  ledgerPanel.hidden=!ledgerEnabled||state.scenario!=="clean";
  refreshLedger();
}
let visibleActions = "";
function renderActions(){
  const buttons=[...interactions,...ledgerActions()]
    .filter(it=>player.position.distanceTo(it.position)<it.radius&&(!it.visible||it.visible()))
    .sort((a,b)=>player.position.distanceToSquared(a.position)-player.position.distanceToSquared(b.position));
  nearest=buttons[0]??null;
  buttons.push({id:"radio",label:state.incident?"Call Kane · route is broken":"Open Kane route radio",position:player.position,radius:0,action:openRadio});
  const markup=buttons.map(a=>`<button class="action" data-action="${a.id}">${a.id==="radio"?"R · ":a===nearest?"E · ":""}${a.label}</button>`).join("");
  if(markup===visibleActions)return;
  visibleActions=markup;el.interact.innerHTML=markup;
  el.interact.querySelectorAll<HTMLButtonElement>("button").forEach(b=>b.onclick=()=>buttons.find(a=>a.id===b.dataset.action)?.action());
}
function snapshotHash(){return checkpointDigest(captureShift());}
function incidentCopy(){return state.incident==="crossing"?"No legal crossing remains between the market raft and the fixed harbor.":state.incident==="power"?"The mission recording is present, but every reachable tower power source is exhausted.":state.incident==="custody"?"The mission recording is inside bonded return after the release authority left duty.":"A complete route to broadcast still exists from this shift state.";}
function renderKanePipeline(){
  const detailsOpen=el.pipeline.querySelector("details")?.open??false;
  const message=document.createElement("p");
  message.className="pipeline-message";
  message.textContent=workerMessage||(state.repairStage==="ready"?"Built-in recovery preview ready.":"The route solver diagnosed this shift locally.");
  const archive=document.createElement("a");
  archive.href="/kane-evidence.html";
  archive.target="_blank";
  archive.rel="noopener";
  archive.textContent="Recorded Kane evidence";
  el.pipeline.replaceChildren(message,archive);
  const job=radioJob;
  if(!job)return;
  const checks=job.checks??[];
  const approved=job.status==="candidate-verified";
  const reproduced=approved||job.baselineConfirmed||["proposing-repair","verifying-candidate","candidate-unverified"].includes(job.status);
  const stages=[
    {title:"Reproduce",detail:reproduced?"Blocker observed":job.status==="reproducing"?"Running":"See report status",done:reproduced,active:job.status==="reproducing"},
    {title:"Propose",detail:job.candidateBuild?"Candidate built":job.status==="proposing-repair"?"Codex drafting":job.phase==="building"?"Building":"Waiting",done:!!job.candidateBuild,active:job.status==="proposing-repair"||job.phase==="building"&&liveChecking},
    {title:"Verify",detail:["recovery","restriction","clean"].map(phase=>{
      const result=checks.find(check=>check.phase===phase)?.status;
      return phase+": "+(result==="verified"?"passed":result?.replaceAll("-"," ")??(job.phase===phase&&liveChecking?"running":"pending"));
    }).join("\n"),done:approved,active:job.status==="verifying-candidate"&&job.phase!=="building"},
    {title:"Resume",detail:approved?"Verified save ready":"Requires three passes",done:approved,active:false},
  ];
  for(const stage of stages){
    const card=document.createElement("div");
    card.className="pipe-step"+(stage.done?" done":stage.active?" active":"");
    const title=document.createElement("strong");
    title.textContent=stage.title;
    card.append(title,stage.detail);
    el.pipeline.append(card);
  }
  const details=document.createElement("details");
  details.className="pipeline-details";
  details.open=detailsOpen;
  const label=document.createElement("summary");
  label.textContent="Live report · checkpoint "+job.digest.toUpperCase();
  details.append(label);
  const fields=[["Job",job.id],["Baseline run",job.run],["Baseline SHA-256",job.build],["Candidate SHA-256",job.candidateBuild]];
  if(job.diagnostic){
    fields.push(["Failed check",job.diagnostic.phase+" · "+job.diagnostic.check],["Expected",job.diagnostic.expected],["Observed",job.diagnostic.observed??"No reliable observation recorded"]);
  }
  for(const [key,value] of fields){
    if(!value)continue;
    const line=document.createElement("div");
    line.textContent=key+" · "+value;
    details.append(line);
  }
  el.pipeline.append(details);
}
function renderRadio(){
  const dead=routeResult.status==="exhausted";el.routeResult.className=`route-result ${dead?"dead":"live"}`;el.routeResult.textContent=dead?"DEAD END CONFIRMED":routeResult.status==="incomplete"?"ROUTE CHECK INCOMPLETE":state.broadcast?"DELIVERY VERIFIED":"ROUTE AVAILABLE";el.routeDetails.textContent=`${incidentCopy()} Checked ${routeResult.explored} mission states.`;
  const captured=reportedCheckpoint??captureShift();
  el.snapshot.innerHTML=`BUILD <b>HARBOR-0.1</b><br>STATE <b>${checkpointDigest(captured).toUpperCase()}</b><br>ACTIONS <b>${captured.state.actionLog.length}</b><br>RECORDING <b>${captured.state.holder.toUpperCase()}</b>`;
  const harborReadout=document.createElement("div");
  harborReadout.textContent=`GANGWAY ${captured.state.gangway.toUpperCase()} · SKIFF ${captured.state.skiff.toUpperCase()} · DESK ${captured.state.towerPower.toUpperCase()}`;
  el.snapshot.append(harborReadout);
  renderKanePipeline();
  if(approvedCheckpoint) el.radioActions.innerHTML='<button class="primary" id="resumeVerified">Resume verified checkpoint</button>';
  else if(liveChecking) el.radioActions.innerHTML="<p>Checking the reported shift…</p>";
  else if(interruptedCheckpoint) el.radioActions.innerHTML='<button class="primary" id="retryReport">Retry saved report</button>';
  else if(state.incident&&!state.repaired&&!replay) el.radioActions.innerHTML=state.repairStage==="idle"?`<button class="primary" id="startRepair">Preview recovery</button>${localPreview?'<button id="liveCheck">Reproduce this shift with Kane</button>':""}`:"<p>Checking the route…</p>";
  else if(state.repairStage==="ready") el.radioActions.innerHTML=`<button class="primary" id="resume">Resume repaired shift</button>`;
  else el.radioActions.innerHTML=`<button id="closeOnly">Return to harbor</button>`;
  document.querySelector<HTMLButtonElement>("#startRepair")?.addEventListener("click",startRepair);document.querySelector<HTMLButtonElement>("#resume")?.addEventListener("click",closeRadio);document.querySelector<HTMLButtonElement>("#closeOnly")?.addEventListener("click",closeRadio);
  document.querySelector<HTMLButtonElement>("#liveCheck")?.addEventListener("click",runLiveCheck);
  document.querySelector<HTMLButtonElement>("#resumeVerified")?.addEventListener("click",resumeVerified);
  document.querySelector<HTMLButtonElement>("#retryReport")?.addEventListener("click",()=>{
    if(interruptedCheckpoint)void followReport(interruptedCheckpoint,undefined,reportId);
  });
}
function openRadio(){
  radioOpen=true;walkQueue=[];velocity.set(0,0,0);el.radio.classList.add("open");
  const saved=localPreview&&!replay&&!approvedCheckpoint&&!liveChecking&&!interruptedCheckpoint?rememberedReport():null;
  if(saved)void followReport(saved.checkpoint,saved.id);
  else renderRadio();
}
function closeRadio(){radioOpen=false;el.radio.classList.remove("open");}
function finishPreview(incident:Incident){
  if(route(state,currentRegion(),incident).status!=="reachable"){
    state.repairStage="idle";renderRadio();toast("This shift needs a different recovery");return;
  }
  commit("Enabled built-in recovery preview",()=>{state.recovery=incident;state.repaired=true;state.repairStage="ready";});
  toast("Built-in recovery is ready to play");
}
function runDemoRepair(){
  const incident=state.incident;
  if(!incident)return;
  workerMessage="";radioJob=null;reportedCheckpoint=null;
  const generation=repairGeneration;
  state.repairStage="verifying";renderRadio();
  pipelineTimer=window.setTimeout(()=>{if(generation===repairGeneration)finishPreview(incident);},250);
}
function startRepair(){runDemoRepair();}
async function resumeVerified(){
  const checkpoint=approvedCheckpoint;
  const id=radioJob?.id;
  const button=document.querySelector<HTMLButtonElement>("#resumeVerified");
  if(!checkpoint?.state.incident||!id||!button)return;
  button.disabled=true;
  const generation=repairGeneration;
  try {
    const response=await fetch(worker+"/jobs/"+encodeURIComponent(id)+"/recovery",{signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw new Error("Approval is unavailable.");
    const result=await response.json();
    const recovered=readCheckpoint(result.save);
    if(!recovered||result.checkpoint!==checkpointDigest(checkpoint)||recovered.state.recovery!==checkpoint.state.incident
      ||recovered.facing!==checkpoint.facing||recovered.position.some((coordinate,index)=>coordinate!==checkpoint.position[index])){
      throw new Error("The approved save did not match the reported checkpoint.");
    }
    if(generation!==repairGeneration)return;
    const existing=readCheckpoint(JSON.parse(localStorage.getItem(verifiedCheckpointSlot)||"null"));
    if(existing?.recoveryJob!==id) {
      localStorage.setItem(verifiedCheckpointSlot,JSON.stringify({...recovered,recoveryJob:id}));
    }
  } catch {
    toast("The verified shift could not open. Check the local worker and try again.");
    button.disabled=false;
    return;
  }
  approvedCheckpoint=null;
  rememberReport(null);
  location.assign("/?shift=verified");
}
function runLiveCheck(){
  if(!localPreview||replay||!state.incident||state.repairStage!=="idle"||liveChecking)return;
  void followReport(structuredClone(captureShift()));
}
async function followReport(checkpoint:Checkpoint, existingId?:string, retryId?:string){
  const generation=repairGeneration;
  liveChecking=true;
  interruptedCheckpoint=null;
  radioJob=null;
  reportedCheckpoint=checkpoint;
  reportId=existingId??retryId;
  state.repairStage="reproducing";
  workerMessage=existingId?"Reconnecting to the saved Kane report.":"Kane is opening an isolated copy of this checkpoint.";
  renderRadio();
  try {
    const response=existingId
      ?await fetch(worker+"/jobs/"+encodeURIComponent(existingId),{signal:AbortSignal.timeout(5000)})
      :await fetch(worker+"/jobs"+(retryId?"/"+encodeURIComponent(retryId)+"/retry":""),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(checkpoint),signal:AbortSignal.timeout(5000)});
    let job=await response.json();
    if(!response.ok)throw new Error(typeof job.error==="string"?job.error:"The worker rejected the request.");
    if(job.digest!==checkpointDigest(checkpoint))throw new Error("Checkpoint digest did not match.");
    if(generation!==repairGeneration)return;
    reportId=job.id??reportId;
    if(reportId)rememberReport({id:reportId,checkpoint});
    while(generation===repairGeneration&&["reproducing","proposing-repair","verifying-candidate"].includes(job.status)){
      radioJob=job;
      if(job.status==="proposing-repair"&&state.repairStage==="reproducing"){
        state.repairStage="patching";
        workerMessage="Kane reproduced the checkpoint. Codex is proposing a recovery.";
      }
      if(job.status==="verifying-candidate"){
        state.repairStage="verifying";
        workerMessage=`Kane is checking the candidate: ${job.phase??"starting"}.`;
      }
      renderRadio();
      await new Promise(resolve=>window.setTimeout(resolve,2000));
      const status=await fetch(worker+"/jobs/"+encodeURIComponent(job.id),{signal:AbortSignal.timeout(5000)});
      if(!status.ok)throw new Error("Kane run status is unavailable.");
      job=await status.json();
    }
    if(generation!==repairGeneration)return;
    radioJob=job;
    if(job.status==="candidate-verified"&&job.digest===checkpointDigest(checkpoint)){
      approvedCheckpoint=checkpoint;
      workerMessage=`Kane verified the recovery, restriction, and clean mission. Resume checkpoint ${job.digest.toUpperCase()} in a separate save slot.`;
    }else if(job.status==="interrupted"||job.status==="outdated-build"){
      interruptedCheckpoint=checkpoint;
      workerMessage=job.status==="interrupted"
        ?"The worker stopped during this report. Retry the saved checkpoint to start a new check."
        :"The game bundle changed after this check. Retry the saved checkpoint against the current build.";
    }else if(job.failure==="kane-authentication"){
      interruptedCheckpoint=checkpoint;
      workerMessage="Kane needs a fresh sign-in. Run kane-cli.cmd login --oauth and try this checkpoint again.";
    }else if(job.failure==="local-permission"){
      interruptedCheckpoint=checkpoint;
      workerMessage="Kane could not write its local evidence. Check the worker terminal before retrying.";
    }else if(job.status==="infrastructure-error"){
      interruptedCheckpoint=checkpoint;
      const instructions:Record<string,string>={
        "codex-usage-limit":"Codex is at its usage limit. Retry after the limit resets.",
        "codex-authentication":"Sign in to the local Codex CLI, then retry.",
        "codex-unavailable":"Check the local Codex CLI and its network connection, then retry.",
        "kane-executable":"The worker could not launch Kane CLI. Check the installation and worker terminal, then retry.",
        "chrome-startup":"Chrome could not start reliably. Check the worker terminal, then retry.",
        "kane-timeout":"Kane timed out. Verify Chrome and the preview are still running, then retry.",
        "missing-terminal":"Kane ended without a usable terminal event. Review the run output and retry.",
        "missing-evidence":"Kane returned no readable evidence pack. Check the local evidence folder and retry.",
        "unreliable-observation":"Kane could not resolve the assertion. Review the failed check and retry the same saved report.",
        "build-changed":"The served game changed during the run. Keep the production preview stable and retry.",
        "candidate-build":"The candidate preview failed to build or start. Check the worker terminal and port 4174.",
      };
      workerMessage=instructions[job.failure]??"The worker could not finish this check. Check its terminal and retry the saved report.";
    }else if(job.status==="candidate-unverified"){
      workerMessage=`Candidate verification did not pass all three browser checks. Baseline run ${job.run}.`;
    }else if(job.status==="candidate-attempts-exhausted"){
      workerMessage=`Both candidate attempts ended without a verified repair. The original shift is saved.${job.run?` Baseline run ${job.run}.`:""}`;
    }else if(job.status==="candidate-error"){
      workerMessage=`Kane reproduced the checkpoint, but Codex did not return a valid repair. Evidence run ${job.run}.`;
    }else{
      workerMessage=`Kane could not confirm the replay (${job.status}).${job.run?` Run ${job.run}.`:""}`;
    }
  } catch(error) {
    if(generation===repairGeneration){
      if(reportId)interruptedCheckpoint=checkpoint;
      workerMessage=error instanceof TypeError||error instanceof DOMException
        ?"Could not reach the local Kane worker. Check that it is running, then retry."
        :error instanceof Error?error.message:"The local worker could not complete this report.";
    }
  } finally {
    if(generation===repairGeneration){liveChecking=false;state.repairStage="idle";renderRadio();}
  }
}
el.closeRadio.onclick=closeRadio;

const clock=new THREE.Clock();const velocity=new THREE.Vector3();const desired=new THREE.Vector3();const cameraTarget=new THREE.Vector3();
const cameraGoal=new THREE.Vector3(), cameraDirection=new THREE.Vector3(), cameraHit=new THREE.Vector3();
const cameraForward=new THREE.Vector3(), cameraRight=new THREE.Vector3(), cameraLook=new THREE.Vector3(), cameraFocus=new THREE.Vector3();
const cameraRay=new THREE.Ray();
let cameraYaw=2.55,cameraElevation=1.10,cameraReady=false,lookTime=-Infinity;
let lookPointer:number|null=null;
const view=renderer.domElement;
view.addEventListener("contextmenu",event=>event.preventDefault());
view.addEventListener("pointerdown",event=>{
  if(radioOpen||(event.button!==2&&event.pointerType!=="touch"))return;
  lookPointer=event.pointerId;
  view.setPointerCapture(event.pointerId);
});
view.addEventListener("pointermove",event=>{
  if(lookPointer!==event.pointerId)return;
  cameraYaw-=event.movementX*.008;
  cameraElevation=THREE.MathUtils.clamp(cameraElevation+event.movementY*.018,-.28,3.6);
  lookTime=clock.elapsedTime;
});
view.addEventListener("lostpointercapture",()=>{lookPointer=null;});
const officeWall=new THREE.Box3(new THREE.Vector3(-11.9,.15,6.9),new THREE.Vector3(-6.1,4.38,10.7));
const cameraWalls=[
  new THREE.Box3(new THREE.Vector3(towerCore.left,0,towerCore.back),new THREE.Vector3(towerCore.right,19,towerCore.front)),
  officeWall,
];
const movementKeys=new Set(["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","KeyW","KeyS","KeyA","KeyD"]);
addEventListener("keydown",event=>{
  if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey)return;
  const target=event.target;
  if(target instanceof HTMLElement&&(target.isContentEditable||target.matches("input, textarea, select")))return;
  if(movementKeys.has(event.code)){
    if(radioOpen)return;
    event.preventDefault();
    keys.add(event.code);
    walkQueue=[];
    return;
  }
  if(event.code==="ShiftLeft"||event.code==="ShiftRight")keys.add(event.code);
  if(event.repeat)return;
  if(event.code==="KeyE"&&!radioOpen)nearest?.action();
  if(event.code==="KeyL"&&!radioOpen&&!ledgerPanel.hidden)ledgerPanel.open=!ledgerPanel.open;
  if(event.code==="KeyR"){
    if(radioOpen)closeRadio();
    else openRadio();
  }
  if(event.code==="Escape"&&radioOpen)closeRadio();
});
addEventListener("keyup",event=>keys.delete(event.code));
addEventListener("blur",()=>keys.clear());

function quayDepth(x:number){
  const promenade=x>-5.4&&x<13.9;
  return {min:x>=15?-8.8:-6.9,max:x>=15?2.9:promenade?12.65:10.8};
}
function constrain(previousX:number,previousZ:number){
  const region=regionAt(previousX);
  const gapOpen=state.gangway==="open"&&Math.abs(player.position.z-1)<1.1;
  if(region==="market"){
    player.position.x=THREE.MathUtils.clamp(player.position.x,state.gangway==="raised"?-37:-29,state.gangway==="raised"?-19:gapOpen?26:-13.01);
    player.position.z=THREE.MathUtils.clamp(player.position.z,-8.8,10.8);
  }else{
    player.position.x=THREE.MathUtils.clamp(player.position.x,gapOpen?-29:-13,25.8);
    let depth=quayDepth(player.position.x);
    if(previousZ<depth.min||previousZ>depth.max){
      player.position.x=previousX;
      depth=quayDepth(previousX);
    }
    player.position.z=THREE.MathUtils.clamp(player.position.z,depth.min,depth.max);
  }
  const previousFloor=harborFloor(previousX,previousZ);
  const outsideOffice=(x:number,z:number)=>x<officeWall.min.x-.18||x>officeWall.max.x+.18||z<officeWall.min.z-.18||z>officeWall.max.z+.18;
  const existingInsideOffice=!outsideOffice(previousX,previousZ);
  const legal=(x:number,z:number)=>!towerWall(x,z)&&(existingInsideOffice||outsideOffice(x,z))&&Math.abs(harborFloor(x,z)-previousFloor)<.36;
  if(!legal(player.position.x,player.position.z)){
    if(legal(player.position.x,previousZ))player.position.z=previousZ;
    else if(legal(previousX,player.position.z))player.position.x=previousX;
    else {player.position.x=previousX;player.position.z=previousZ;}
  }
  if(player.position.x!==previousX||player.position.z!==previousZ){
    player.position.y=harborFloor(player.position.x,player.position.z);
  }
}
function advanceWalk(dt:number){
  const target=walkQueue[0];
  if(!target)return false;
  desired.set(target[0]-player.position.x,0,target[1]-player.position.z);
  if(desired.lengthSq()<0.0025){walkQueue.shift();return true;}
  const previousX=player.position.x,previousZ=player.position.z;
  player.rotation.y=Math.atan2(desired.x,desired.z);
  if(clock.elapsedTime-lookTime>4){
    const turn=player.rotation.y-cameraYaw;
    cameraYaw+=Math.atan2(Math.sin(turn),Math.cos(turn))*(1-Math.exp(-dt*2.5));
  }
  player.position.add(desired.setLength(Math.min(desired.length(),dt*7)));
  constrain(previousX,previousZ);
  return true;
}
function animateDeparture(dt:number){
  if(departureTime===null)return 0;
  departureTime+=dt;
  const hinge=THREE.MathUtils.smoothstep(departureTime,0,.58);
  const drift=THREE.MathUtils.smoothstep(departureTime,.68,2.2);
  const offset=8*(1-drift);
  gangway.rotation.z=raisedGangway*hinge;
  market.position.x=-8*drift;
  courier.position.set(offset,0,0).applyAxisAngle(new THREE.Vector3(0,1,0),-player.rotation.y);
  if(departureTime>=2.2||reducedMotion.checked){departureTime=null;syncHarbor();return 0;}
  return offset;
}
function aimCamera(dt:number,departureOffset:number){
  cameraTarget.copy(player.position);
  cameraTarget.x+=departureOffset;
  cameraTarget.y+=1.44;
  const fromRadioDeck=currentRegion()==="tower"&&player.position.z<=towerStair.back;
  const widen=departureTime===null?0:1.55*Math.sin(Math.PI*departureTime/2.2);
  cameraForward.set(Math.sin(cameraYaw),0,Math.cos(cameraYaw));
  cameraRight.set(-cameraForward.z,0,cameraForward.x);
  cameraGoal.copy(cameraTarget).addScaledVector(cameraForward,-(fromRadioDeck?3.9:4.85)-widen).addScaledVector(cameraRight,.93);
  cameraGoal.y+=cameraElevation;
  cameraLook.copy(cameraTarget).addScaledVector(cameraForward,3.9).addScaledVector(cameraRight,.70);
  cameraLook.y-=.28+(1.1-cameraElevation)*.55;
  const blend=!cameraReady||reducedMotion.checked?1:1-Math.exp(-dt*8);
  camera.position.lerp(cameraGoal,blend);
  cameraFocus.lerp(cameraLook,blend);
  cameraReady=true;
  cameraDirection.subVectors(camera.position,cameraTarget);
  let distance=cameraDirection.length();
  cameraDirection.normalize();
  cameraRay.set(cameraTarget,cameraDirection);
  for(const wall of cameraWalls){
    if(wall.containsPoint(cameraTarget))continue;
    if(cameraRay.intersectBox(wall,cameraHit))distance=Math.min(distance,Math.max(.86,cameraHit.distanceTo(cameraTarget)-.20));
  }
  camera.position.copy(cameraTarget).addScaledVector(cameraDirection,distance);
  camera.lookAt(cameraFocus);
}
let stride=0,stepBlend=0;
function animate(){
  requestAnimationFrame(animate);
  const elapsed=clock.getDelta(),dt=Math.min(elapsed,.035),t=clock.elapsedTime;
  waterMat.uniforms.time.value=reducedMotion.checked?0:t;
  const lastX=player.position.x,lastZ=player.position.z;
  const departureOffset=animateDeparture(dt);
  if(departureTime!==null&&!lowGraphics.checked&&Math.floor((departureTime-dt)*5)!==Math.floor(departureTime*5))renderer.shadowMap.needsUpdate=true;
  const worldMotion=!reducedMotion.checked;
  crew.update(state,t,worldMotion);
  skiff.position.y=-.5+(worldMotion ? .08*Math.sin(t*2.1) : 0);
  skiff.rotation.z=worldMotion ? .026*Math.sin(t*1.57) : 0;
  waterMat.uniforms.marketOffset.value=market.position.x;
  waterMat.uniforms.signOn.value=Number(state.signLit);
  sealedCase.visible=state.holder!=="player";
  if(state.holder==="cage")sealedCase.position.set(3.16,1.22,-8.48);
  else if(state.holder==="tower")sealedCase.position.set(19.25,1.48+towerStair.rise,-7.61);
  else if(state.holder==="courier")sealedCase.position.copy(crew.courier.position).add(new THREE.Vector3(.32,.65,.2));
  if(!radioOpen&&departureTime===null){
    const horizontal=Number(keys.has("ArrowRight")||keys.has("KeyD"))-Number(keys.has("ArrowLeft")||keys.has("KeyA"));
    const vertical=Number(keys.has("ArrowDown")||keys.has("KeyS"))-Number(keys.has("ArrowUp")||keys.has("KeyW"));
    if(horizontal||vertical)walkQueue=[];
    if(!advanceWalk(dt)){
      desired.set(horizontal*-Math.cos(cameraYaw)-vertical*Math.sin(cameraYaw),0,horizontal*Math.sin(cameraYaw)-vertical*Math.cos(cameraYaw));
      if(desired.lengthSq()>0){desired.normalize().multiplyScalar(keys.has("ShiftLeft")||keys.has("ShiftRight")?8:4.8);velocity.lerp(desired,1-Math.exp(-dt*10));player.rotation.y=Math.atan2(velocity.x,velocity.z);}else velocity.multiplyScalar(Math.exp(-dt*8));
      const previousX=player.position.x,previousZ=player.position.z;
      player.position.addScaledVector(velocity,dt);constrain(previousX,previousZ);
    }
  }
  const movement=Math.hypot(player.position.x-lastX,player.position.z-lastZ);
  stride+=movement*5.1;
  stepBlend=THREE.MathUtils.lerp(stepBlend,Math.min(1,movement/Math.max(dt*3.7,.001)),1-Math.exp(-dt*12));
  poseCourier(stride,worldMotion?stepBlend:0);
  courier.position.y=worldMotion?Math.abs(Math.sin(stride))*.044*stepBlend:0;
  const region=currentRegion();
  if(region!==lastNavigationRegion||state.gangway!==lastNavigationGangway){
    lastNavigationRegion=region;lastNavigationGangway=state.gangway;
    walkButtons.forEach((button,index)=>{button.disabled=!walkingRoute(state,[player.position.x,player.position.z],destinations[index]);});
  }
  aimCamera(dt,departureOffset);
  footShadow.position.set(player.position.x+departureOffset,player.position.y+.015,player.position.z);
  el.location.textContent=locationName();renderActions();if(captionTimer>0){captionTimer-=dt;if(captionTimer<=0)el.caption.classList.remove("visible");}renderer.render(scene,camera);
  if(frameMeter.checked){
    frameSamples++;frameWindow+=elapsed;
    if(frameWindow>=1.5){frameRate.value=`${(frameSamples/frameWindow).toFixed(0)} FPS · ${innerWidth}×${innerHeight}`;frameSamples=0;frameWindow=0;}
  }else{frameSamples=0;frameWindow=0;}
}
addEventListener("resize",()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});
let lastNavigationRegion:Region|undefined;
let lastNavigationGangway:GameState["gangway"]|undefined;
let frameSamples=0,frameWindow=0;
if(!restoreSavedShift())setScenario("clean");animate();
