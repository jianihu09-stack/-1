(() => {
'use strict';

const B = window.BABYLON;
const $ = (id) => document.getElementById(id);
const canvas = $('gameCanvas');
const START_Z = -1740;
const FINISH_Z = 1780;
const CHECKPOINT_Z = [-1160, -580, 0, 580, 1160, 1600];
const DISCOVERY_POINTS = [
  {id:'glacier',z:-1370,offset:34,name:'蓝冰观景台',region:'冰川高地',detail:'记录冰川边缘的蓝白色冰层与远处山脊。'},
  {id:'glacier-cable',z:-1100,offset:-42,name:'冰川缆车上站',region:'冰川高地',detail:'从高处观察冰川谷地与山脉轮廓。'},
  {id:'pines',z:-760,offset:-38,name:'云杉林木屋',region:'针叶林谷',detail:'记录林间木屋、针叶林与山谷植被。'},
  {id:'forest-bridge',z:-430,offset:54,name:'林间木桥',region:'针叶林谷',detail:'探索横跨林间溪流的步行木桥。'},
  {id:'ridge',z:-110,offset:42,name:'风脊观景点',region:'高山草甸',detail:'观察山脊风向标与开阔草甸。'},
  {id:'weather-station',z:240,offset:-58,name:'高山气象站',region:'高山草甸',detail:'了解高山天气观测与云层变化。'},
  {id:'meadow',z:520,offset:-36,name:'高山花甸',region:'高山草甸',detail:'记录高山花甸与季节性植物景观。'},
  {id:'waterfall',z:830,offset:58,name:'瀑布步道',region:'冰湖山谷',detail:'沿步行观景点查看山谷瀑布与溪流。'},
  {id:'lake',z:1090,offset:38,name:'翡翠冰湖',region:'冰湖山谷',detail:'记录冰湖颜色、湖岸和周围雪峰。'},
  {id:'lake-pier',z:1320,offset:-52,name:'湖畔木栈道',region:'冰湖山谷',detail:'探索湖畔栈道与湿地观景区域。'},
  {id:'village',z:1510,offset:-32,name:'山谷小镇',region:'冰湖山谷',detail:'记录山谷小镇的建筑与公共广场。'},
  {id:'village-square',z:1690,offset:30,name:'山谷中心广场',region:'冰湖山谷',detail:'完成山谷公共空间的最后一处观察记录。'}
];
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const V = (x, y, z) => new B.Vector3(x, y, z);
const C = (hex) => B.Color3.FromHexString(hex);
const PROFILE_STORAGE_KEY='ridgeline-expedition-profile-v1';
function loadExpeditionProfile(){
  try{
    const saved=JSON.parse(localStorage.getItem(PROFILE_STORAGE_KEY)||'null');
    return {xp:Math.max(0,Number(saved?.xp)||0),discovered:Array.isArray(saved?.discovered)?Array.from(new Set(saved.discovered.filter(x=>typeof x==='string'))):[]};
  }catch(_){return {xp:0,discovered:[]};}
}
let expeditionProfile=loadExpeditionProfile();
const WORLD_REGIONS=[
  {name:'冰川高地',start:-1740,end:-1031,detail:'冰川、雪峰与高处观景台'},
  {name:'针叶林谷',start:-1030,end:-281,detail:'云杉森林、木屋与溪谷'},
  {name:'高山草甸',start:-280,end:649,detail:'开阔草甸、山脊与气象站'},
  {name:'冰湖山谷',start:650,end:1780,detail:'瀑布、冰湖与山谷小镇'}
];
function expeditionRank(){
  const level=Math.min(10,1+Math.floor(expeditionProfile.xp/1000));
  const names=['初访旅人','山谷观察员','自然记录员','高山向导','山地探索家','阿尔卑斯学者','山谷守望者','远景勘察员','山地博物家','阿尔卑斯传奇'];
  return {level,name:names[level-1],progress:(expeditionProfile.xp%1000)/1000,next:Math.max(0,level*1000-expeditionProfile.xp)};
}
function saveExpeditionProfile(){
  try{localStorage.setItem(PROFILE_STORAGE_KEY,JSON.stringify(expeditionProfile));}catch(error){console.warn('Expedition progress could not be saved:',error);}
}
const MODES = {
  bike: { name: '山地自行车', max: 10, accel: 5.5, turn: 0.82, grip: 8.0 },
  snow: { name: '单板滑雪', max: 10, accel: 4.8, turn: 0.72, grip: 10.0 },
  tour: { name: '双板滑雪', max: 8, accel: 4.2, turn: 0.66, grip: 12.0 }
};
let engine, scene, camera, shadowGenerator;
let havokInstance=null, terrainPhysics=null, playerPhysics=null, renderingPipeline=null, physicsEnabled=false;
let sunLight=null, ambientLight=null;
let riderRig={};
let cloudNodes=[];
let discoveriesFound=new Set();
let activityMode='route', selectedActivity='route';
let journalReturnState='playing',mapReturnState='playing',activeRegion=null;
let playerRoot, trickRoot, riderRoot, bikeGroup, snowGroup, glideGroup, skiPoleGroup;
let wheelFront, wheelRear, playerMeshes = [];
let importedBikeGroup = null, importedBikeLoaded = false;
let environmentAssetCount=0;
const environmentAssets={};
let mode = 'bike', selectedMode = 'bike', state = 'menu';
let elapsed = 0, score = 0, checkpointIndex = 0;
let heading = 0, speed = 0;
let boostToastShown = false;
let toastTimer = 0, lastFrame = 0, sceneTime = 0;
let stickPointer = null;
const input = { left:false, right:false, forward:false, reverse:false, boost:false, stick:0 };
const activePointers = new Map();
const playerPosition = { x:0, z:START_Z };
const materials = {};
const isMobile = matchMedia('(pointer:coarse)').matches || innerWidth < 760;
let audioContext=null,audioMaster=null,windGain=null,rollGain=null,chainGain=null;
let windFilter=null,rollFilter=null,chainOsc=null,soundEnabled=true;
function createNoiseLoop(ctx,filterType,frequency,gainValue){
  const buffer=ctx.createBuffer(1,ctx.sampleRate*2,ctx.sampleRate);
  const data=buffer.getChannelData(0);
  for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1;
  const source=ctx.createBufferSource();source.buffer=buffer;source.loop=true;
  const filter=ctx.createBiquadFilter();filter.type=filterType;filter.frequency.value=frequency;
  const gain=ctx.createGain();gain.gain.value=gainValue;
  source.connect(filter);filter.connect(gain);gain.connect(audioMaster);source.start();
  return {gain,filter};
}
function initAudio(){
  if(audioContext){if(audioContext.state==='suspended')audioContext.resume().catch(()=>{});return;}
  try{
    const AudioCtor=window.AudioContext||window.webkitAudioContext;
    if(!AudioCtor)return;
    audioContext=new AudioCtor();
    audioMaster=audioContext.createGain();audioMaster.gain.value=soundEnabled ? .72 : 0;
    audioMaster.connect(audioContext.destination);
    const wind=createNoiseLoop(audioContext,'lowpass',520,.014);
    windGain=wind.gain;windFilter=wind.filter;
    const roll=createNoiseLoop(audioContext,'bandpass',310,.0001);
    rollGain=roll.gain;rollFilter=roll.filter;
    chainOsc=audioContext.createOscillator();chainOsc.type='triangle';chainOsc.frequency.value=74;
    const chainFilter=audioContext.createBiquadFilter();chainFilter.type='lowpass';chainFilter.frequency.value=260;
    chainGain=audioContext.createGain();chainGain.gain.value=.0001;
    chainOsc.connect(chainFilter);chainFilter.connect(chainGain);chainGain.connect(audioMaster);chainOsc.start();
  }catch(error){console.warn('Audio initialization unavailable:',error);audioContext=null;}
}
function updateAudio(){
  if(!audioContext||!audioMaster)return;
  const now=audioContext.currentTime,moving=state==='playing',velocity=Math.abs(speed);
  windGain.gain.setTargetAtTime(moving ? .014+velocity*.0012 : .006,now,.35);
  windFilter.frequency.setTargetAtTime(360+velocity*115,now,.3);
  rollGain.gain.setTargetAtTime(moving ? Math.min(.012,velocity*.00105) : .0001,now,.18);
  rollFilter.frequency.setTargetAtTime(mode==='snow'?520:mode==='bike'?310:220,now,.25);
  chainGain.gain.setTargetAtTime(moving&&mode==='bike'&&velocity>.7 ? .0012+velocity*.00012 : .0001,now,.22);
  chainOsc.frequency.setTargetAtTime(62+velocity*7,now,.2);
}
function playUiSound(){
  if(!soundEnabled)return;initAudio();if(!audioContext)return;
  const t=audioContext.currentTime,osc=audioContext.createOscillator(),gain=audioContext.createGain();
  osc.type='sine';osc.frequency.setValueAtTime(560,t);osc.frequency.exponentialRampToValueAtTime(390,t+.085);
  gain.gain.setValueAtTime(.0001,t);gain.gain.exponentialRampToValueAtTime(.045,t+.012);gain.gain.exponentialRampToValueAtTime(.0001,t+.12);
  osc.connect(gain);gain.connect(audioMaster);osc.start(t);osc.stop(t+.13);
}
function playDiscoverySound(){
  if(!soundEnabled)return;initAudio();if(!audioContext)return;
  const t=audioContext.currentTime;
  [523.25,659.25,783.99].forEach((frequency,index)=>{
    const osc=audioContext.createOscillator(),gain=audioContext.createGain(),start=t+index*.105;
    osc.type='sine';osc.frequency.value=frequency;
    gain.gain.setValueAtTime(.0001,start);gain.gain.exponentialRampToValueAtTime(.055,start+.025);gain.gain.exponentialRampToValueAtTime(.0001,start+.32);
    osc.connect(gain);gain.connect(audioMaster);osc.start(start);osc.stop(start+.34);
  });
}
function toggleSound(){
  soundEnabled=!soundEnabled;
  const button=$('soundButton');if(button)button.textContent=soundEnabled?'声音：开':'声音：关';
  if(soundEnabled){initAudio();if(audioMaster)audioMaster.gain.setTargetAtTime(.72,audioContext.currentTime,.04);playUiSound();}
  else if(audioMaster)audioMaster.gain.setTargetAtTime(0,audioContext.currentTime,.04);
}

function routeX(z) {
  return Math.sin(z * 0.00155) * 178 + Math.sin(z * 0.0038) * 42 + Math.sin(z * 0.00048) * 86;
}
function terrainHeight(x, z) {
  const ridgeA = Math.sin((x + z * 0.29) * 0.0022) * 42;
  const ridgeB = Math.cos((z - x * 0.37) * 0.0031) * 25;
  const ridgeC = Math.sin(x * 0.0057 + z * 0.0034) * 11;
  const shoulder = Math.sin(x * 0.0011 + 1.2) * 19;
  const valleyCut = Math.abs(x - routeX(z)) * 0.012;
  const broadSlope = 98 - z * 0.037;
  const peakA = 95 * Math.exp(-(((x + 980) ** 2) / 470000 + ((z + 560) ** 2) / 530000));
  const peakB = 78 * Math.exp(-(((x - 1120) ** 2) / 540000 + ((z + 1050) ** 2) / 600000));
  const peakC = 48 * Math.exp(-(((x - 650) ** 2) / 480000 + ((z - 620) ** 2) / 500000));
  return clamp(broadSlope + ridgeA + ridgeB + ridgeC + shoulder + peakA + peakB + peakC - valleyCut, 8, 315);
}
function mat(name, hex, roughness = 0.82, metallic = 0) {
  const m = new B.StandardMaterial(name, scene);
  m.diffuseColor = C(hex);
  m.specularColor = new B.Color3(0.12,0.14,0.15);
  m.specularPower = 48;
  m.roughness = roughness;
  m.metallic = metallic;
  materials[name] = m;
  return m;
}
function box(name, parent, pos, scale, material, rotation = null) {
  const m = B.MeshBuilder.CreateBox(name, { width:scale[0], height:scale[1], depth:scale[2] }, scene);
  m.parent = parent;
  m.position = V(pos[0],pos[1],pos[2]);
  m.scaling = V(1,1,1);
  m.material = material;
  if (rotation) m.rotation = V(rotation[0],rotation[1],rotation[2]);
  m.isPickable = false;
  return m;
}
function sphere(name, parent, pos, scale, material, segments = 16) {
  const m = B.MeshBuilder.CreateSphere(name,{diameter:1,segments},scene);
  m.parent = parent;
  m.position = V(pos[0],pos[1],pos[2]);
  m.scaling = V(scale[0],scale[1],scale[2]);
  m.material = material;
  m.isPickable = false;
  return m;
}
function polySphere(name,parent,pos,scale,material,subdivisions=1) {
  const m=B.MeshBuilder.CreateIcoSphere(name,{radius:1,subdivisions,flat:true},scene);
  m.parent=parent;
  m.position=V(pos[0],pos[1],pos[2]);
  m.scaling=V(scale[0],scale[1],scale[2]);
  m.material=material;
  m.isPickable=false;
  return m;
}
function polyCylinder(name,parent,pos,height,topDiameter,bottomDiameter,material,tessellation=7,rotation=null) {
  const m=B.MeshBuilder.CreateCylinder(name,{height,diameterTop:topDiameter,diameterBottom:bottomDiameter,tessellation,subdivisions:1},scene);
  m.parent=parent;
  m.position=V(pos[0],pos[1],pos[2]);
  m.material=material;
  m.isPickable=false;
  if(rotation)m.rotation=V(rotation[0],rotation[1],rotation[2]);
  return m;
}
function tube(name, parent, points, radius, material, tessellation = 8) {
  const m = B.MeshBuilder.CreateTube(name,{path:points.map(p=>V(p[0],p[1],p[2])),radius,tessellation,cap:B.Mesh.CAP_ALL},scene);
  m.parent = parent;
  m.material = material;
  m.isPickable = false;
  return m;
}
function makeTerrain() {
  const segments = isMobile ? 128 : 192;
  const half = 2000, size = 4000, step = size / segments;
  const positions = [], indices = [], colors = [], normals = [];
  for (let iz=0; iz<=segments; iz++) {
    for (let ix=0; ix<=segments; ix++) {
      const x=-half+ix*step, z=-half+iz*step, h=terrainHeight(x,z);
      positions.push(x,h,z);
      const grain = Math.sin(x*.011+z*.007)*.022 + Math.sin(x*.037-z*.029)*.009;
      let rgb;
      if (h>178) rgb=[.88+grain,.94+grain,.97+grain];
      else if(h>135) rgb=[.75+grain,.84+grain,.88+grain];
      else if(h>96) rgb=[.57+grain,.66+grain,.65+grain];
      else if(h>52) rgb=[.39+grain,.55+grain,.43+grain];
      else rgb=[.28+grain,.42+grain,.32+grain];
      const biomeTint=z < -1050 ? [1.0,1.02,1.05] : z < -260 ? [.91,1.02,.93] : z < 700 ? [1.03,1.0,.87] : [.88,1.0,1.05];
      colors.push(clamp(rgb[0]*biomeTint[0],0,1),clamp(rgb[1]*biomeTint[1],0,1),clamp(rgb[2]*biomeTint[2],0,1),1);
    }
  }
  const row=segments+1;
  for(let z=0;z<segments;z++) for(let x=0;x<segments;x++) {
    const a=z*row+x,b=a+1,c=a+row,d=c+1;
    indices.push(a,c,b,b,c,d);
  }
  B.VertexData.ComputeNormals(positions,indices,normals);
  const vd=new B.VertexData();
  vd.positions=positions; vd.indices=indices; vd.normals=normals; vd.colors=colors;
  const terrain=new B.Mesh('Alpine terrain',scene);
  vd.applyToMesh(terrain,false);
  const terrainMat=mat('Terrain vertex material','#ffffff',1);
  terrainMat.useVertexColors=true;
  terrainMat.specularColor=new B.Color3(.025,.03,.035);
  terrain.material=terrainMat;
  terrain.receiveShadows=true;
  terrain.isPickable=false;
  return terrain;
}
function makeTrail() {
  const left=[],right=[];
  const steps=500;
  for(let i=0;i<=steps;i++){
    const z=-1900+(3700*i/steps), cx=routeX(z), w=10.5+Math.sin(i*.16)*1.0;
    left.push(V(cx-w,terrainHeight(cx-w,z)+.55,z));
    right.push(V(cx+w,terrainHeight(cx+w,z)+.55,z));
  }
  const road=B.MeshBuilder.CreateRibbon('Winding alpine trail',{pathArray:[left,right],sideOrientation:B.Mesh.DOUBLESIDE},scene);
  const roadMat=mat('Trail surface','#655a4c',.95);
  roadMat.diffuseColor=C('#655a4c');
  road.material=roadMat;
  road.receiveShadows=true;
  const edgeL=[],edgeR=[];
  for(let i=0;i<=steps;i++){
    const z=-1900+(3700*i/steps),cx=routeX(z),w=11.1;
    edgeL.push(V(cx-w,terrainHeight(cx-w,z)+.7,z));
    edgeR.push(V(cx+w,terrainHeight(cx+w,z)+.7,z));
  }
  const edgeMat=mat('Trail edge','#c5c3ad',.8);
  const e1=B.MeshBuilder.CreateTube('Trail left edge',{path:edgeL,radius:.12,tessellation:5},scene);
  const e2=B.MeshBuilder.CreateTube('Trail right edge',{path:edgeR,radius:.12,tessellation:5},scene);
  e1.material=edgeMat;e2.material=edgeMat;
  return road;
}
function seeded(n,seed=1){
  const x=Math.sin(n*127.1+seed*311.7)*43758.5453123;
  return x-Math.floor(x);
}
function makeForest() {
  const trunkMat=mat('Pine bark','#594738',1);
  const pineMatA=mat('Pine dark','#214b3b',1);
  const pineMatB=mat('Pine light','#34664d',1);
  const trunk=B.MeshBuilder.CreateCylinder('Tree trunk source',{height:7,diameter:.65,tessellation:7},scene);
  trunk.material=trunkMat; trunk.position.y=-1200; trunk.isPickable=false;
  const pine1=B.MeshBuilder.CreateCylinder('Tree lower source',{height:10,diameterTop:.05,diameterBottom:8.5,tessellation:8},scene);
  pine1.material=pineMatA;pine1.position.y=-1200;pine1.isPickable=false;
  const pine2=B.MeshBuilder.CreateCylinder('Tree upper source',{height:9,diameterTop:.02,diameterBottom:6.2,tessellation:8},scene);
  pine2.material=pineMatB;pine2.position.y=-1200;pine2.isPickable=false;
  const pine3=B.MeshBuilder.CreateCylinder('Tree crown source',{height:7,diameterTop:0,diameterBottom:4.1,tessellation:8},scene);
  pine3.material=pineMatA;pine3.position.y=-1200;pine3.isPickable=false;
  let made=0, tries=0;
  while(made<(isMobile?320:650) && tries<2400) {
    tries++;
    const x=-1880+seeded(tries,5)*3760;
    const z=-1880+seeded(tries,12)*3760;
    const y=terrainHeight(x,z);
    if(y<23||y>158||Math.abs(x-routeX(z))<72) continue;
    const s=.72+seeded(tries,22)*.62;
    const trunkI=trunk.createInstance('Pine trunk '+made);
    trunkI.position=V(x,y+3.5*s,z);trunkI.scaling=V(s,s,s);
    const p1=pine1.createInstance('Pine lower '+made);
    p1.position=V(x,y+8*s,z);p1.scaling=V(s,s,s);
    const p2=pine2.createInstance('Pine middle '+made);
    p2.position=V(x,y+13*s,z);p2.scaling=V(s,s,s);
    const p3=pine3.createInstance('Pine crown '+made);
    p3.position=V(x,y+18*s,z);p3.scaling=V(s,s,s);
    made++;
  }
  const rockMat=mat('Granite','#737c7b',.98);
  const rockSource=B.MeshBuilder.CreateIcoSphere('Rock source',{radius:1,subdivisions:1},scene);
  rockSource.material=rockMat;rockSource.position.y=-1200;rockSource.isPickable=false;
  for(let i=0;i<(isMobile?120:240);i++){
    const x=-1910+seeded(i,71)*3820,z=-1900+seeded(i,88)*3800;
    if(Math.abs(x-routeX(z))<28) continue;
    const y=terrainHeight(x,z), sc=2+seeded(i,99)*7;
    const r=rockSource.createInstance('Granite boulder '+i);
    r.position=V(x,y+sc*.25,z);r.scaling=V(sc,sc*.55,sc*.82);r.rotation=V(seeded(i,33),seeded(i,44)*TAU,seeded(i,55));
  }
}
function makeHutsAndRidges() {
  const wood=mat('Lodge timber','#59483b'),roof=mat('Lodge roof','#33444a'),snow=mat('Roof snow','#dbe8e8'),ice=mat('Glacier blue','#8ebbc6',.3);
  for(let i=0;i<12;i++){
    const z=-1500+seeded(i,17)*2850;
    const x=(i%2?1:-1)*(350+seeded(i,31)*540),y=terrainHeight(x,z);
    const hut=new B.TransformNode('Mountain lodge '+i,scene);
    box('Lodge body',hut,[0,3.1,0],[13,6,11],wood);
    box('Lodge roof',hut,[0,6.7,0],[15,1.8,12],roof,[0,0,.08]);
    box('Fresh snow roof',hut,[0,7.7,0],[14.5,.45,11.5],snow);
    box('Lodge door',hut,[0,1.55,5.56],[2.1,3.1,.18],roof);
    hut.position=V(x,y,z);
  }
  const ridgeMat=mat('Distant mountain','#607b83');
  for(let i=0;i<24;i++){
    const a=i/24*TAU, r=1870+seeded(i,82)*180;
    const x=Math.cos(a)*r,z=Math.sin(a)*r,y=terrainHeight(x*.72,z*.72);
    const peak=B.MeshBuilder.CreateCylinder('Distant alpine summit '+i,{height:180+seeded(i,93)*170,diameterTop:0,diameterBottom:170+seeded(i,13)*100,tessellation:7},scene);
    peak.position=V(x,y+75,z);peak.rotation.y=seeded(i,45)*TAU;peak.material=ridgeMat;peak.isPickable=false;
  }
  // Safe roadside rest stops and lookout decks.
  const deckMat=mat('Lookout deck timber','#806f59',.9);
  const railMat=mat('Lookout railing','#d2ddd4',.52,.12);
  const iceMat=mat('Frozen lake surface','#8dbdc9',.22,.16);
  for(let i=0;i<6;i++){
    const z=-1180+i*560;
    const side=i%2===0?1:-1;
    const x=routeX(z)+side*62;
    const y=terrainHeight(x,z);
    box('Lookout platform '+i,sceneRoot,[x,y+1.0,z],[17,1.1,14],deckMat);
    box('Lookout rail back '+i,sceneRoot,[x,y+3.0,z-6.5],[17,.18,.18],railMat);
    box('Lookout rail side A '+i,sceneRoot,[x-side*8.2,y+3.0,z],[.18,.18,13],railMat);
    box('Lookout rail side B '+i,sceneRoot,[x+side*8.2,y+3.0,z],[.18,.18,13],railMat);
    box('Lookout bench seat '+i,sceneRoot,[x,y+2.0,z+2.6],[4.5,.3,1.0],wood);
  }
  // A distant frozen lake adds a recognizable alpine landmark.
  const lake=B.MeshBuilder.CreateCylinder('Frozen alpine lake',{height:1,diameter:330,tessellation:72},scene);
  lake.position=V(880,terrainHeight(880,1020)+.3,1020);
  lake.scaling.y=.18;lake.material=iceMat;lake.isPickable=false;
  const lakeEdge=B.MeshBuilder.CreateTorus('Frozen lake shore',{diameter:330,thickness:2.5,tessellation:72},scene);
  lakeEdge.position=V(880,terrainHeight(880,1020)+.12,1020);
  lakeEdge.scaling.y=.18;lakeEdge.material=ice;lakeEdge.isPickable=false;
}
function makePanoramaCableway() {
  const cableMat=mat('Cableway steel','#586c70',.36,.6);
  const cabinBody=mat('Panorama gondola body','#d8e8df',.38,.14);
  const cabinGlass=mat('Panorama gondola glass','#385966',.16,.28);
  const cabinTrim=mat('Panorama gondola trim','#e8bd74',.42,.12);
  const start=V(-720,terrainHeight(-720,-900)+185,-900);
  const end=V(850,terrainHeight(850,1150)+178,1150);
  const cablePoints=[];
  for(let i=0;i<=24;i++){
    const t=i/24;
    const p=B.Vector3.Lerp(start,end,t);
    p.y-=Math.sin(t*Math.PI)*36;
    cablePoints.push(p);
  }
  const rope=B.MeshBuilder.CreateTube('Alpine panorama cable',{path:cablePoints,radius:.075,tessellation:7},scene);
  rope.material=cableMat;rope.isPickable=false;
  const terminalMat=mat('Cableway terminal stone','#667e7e',.86);
  for(const [i,p] of [[0,start],[1,end]]){
    const terminal=new B.TransformNode('Cableway terminal '+i,scene);
    terminal.parent=sceneRoot;
    terminal.position=V(p.x,terrainHeight(p.x,p.z),p.z);
    box('Cableway station base '+i,terminal,[0,4,0],[19,8,15],terminalMat);
    box('Cableway station roof '+i,terminal,[0,8.8,0],[22,1.6,18],cabinTrim);
    for(const side of [-1,1])box('Cableway support '+i+' '+side,terminal,[side*7,12,0],[.75,8,.75],cableMat);
  }
  for(let i=0;i<4;i++){
    const t=.16+i*.22;
    const p=B.Vector3.Lerp(start,end,t);
    p.y-=Math.sin(t*Math.PI)*36;
    p.y-=8;
    const cabin=new B.TransformNode('Alpine gondola cabin '+i,scene);
    cabin.parent=sceneRoot;
    cabin.position=p;
    cabin.rotation.y=Math.atan2(end.x-start.x,end.z-start.z);
    box('Gondola cabin frame '+i,cabin,[0,0,0],[4.5,3.0,3.4],cabinBody);
    box('Gondola front glazing '+i,cabin,[0,.1,1.74],[3.65,2.05,.08],cabinGlass);
    box('Gondola rear glazing '+i,cabin,[0,.1,-1.74],[3.65,2.05,.08],cabinGlass);
    box('Gondola roof '+i,cabin,[0,1.58,0],[4.8,.22,3.7],cabinTrim);
    box('Gondola hanger '+i,cabin,[0,2.6,0],[.18,2.2,.18],cableMat);
  }
}
function makeAlpineBridge() {
  const timber=mat('Bridge weathered timber','#79644e',.95);
  const rail=mat('Bridge pale rail','#d8e4d9',.68);
  const bridge=new B.TransformNode('Forest ravine footbridge',scene);
  bridge.parent=sceneRoot;
  const z=-340,x=routeX(z)+82,y=terrainHeight(x,z);
  bridge.position=V(x,y,z);
  bridge.rotation.y=Math.atan2(routeX(z+20)-routeX(z-20),40);
  box('Bridge deck',bridge,[0,0,0],[12,.6,42],timber);
  for(const side of [-1,1]){
    box('Bridge rail '+side,bridge,[side*5.4,1.7,0],[.28,2.5,42],rail);
    for(let i=0;i<7;i++)box('Bridge baluster '+side+' '+i,bridge,[side*5.4,1.25,-18+i*6],[.22,2.1,.22],rail);
  }
  for(const zOffset of [-17,17])for(const side of [-1,1]){
    box('Bridge support '+zOffset+' '+side,bridge,[side*5.4,-2,zOffset],[.6,4,.6],timber);
  }
}
function makeCheckpoints() {
  const postMat=mat('Checkpoint ivory','#e4eee7',.4);
  const accent=mat('Checkpoint mint','#a7e1c4',.35);
  const finishMat=mat('Finish gold','#f1d18b',.3,.1);
  CHECKPOINT_Z.forEach((z,i)=>{
    const x=routeX(z),y=terrainHeight(x,z)+.8;
    box('Checkpoint left '+i,sceneRoot,[x-13,y+6,z],[1.1,12,1.1],postMat);
    box('Checkpoint right '+i,sceneRoot,[x+13,y+6,z],[1.1,12,1.1],postMat);
    box('Checkpoint top '+i,sceneRoot,[x,y+12,z],[27,1.1,1.1],accent);
    box('Checkpoint marker '+i,sceneRoot,[x,y+14.3,z],[8,1.5,.4],accent);
  });
  const x=routeX(FINISH_Z),y=terrainHeight(x,FINISH_Z)+.8;
  box('Finish left',sceneRoot,[x-17,y+7,FINISH_Z],[1.5,14,1.5],finishMat);
  box('Finish right',sceneRoot,[x+17,y+7,FINISH_Z],[1.5,14,1.5],finishMat);
  box('Finish header',sceneRoot,[x,y+14,FINISH_Z],[35,1.5,1.5],finishMat);
}
let sceneRoot;
function makeCharacter() {
  playerRoot=B.MeshBuilder.CreateBox('Vehicle physics hull',{width:1.18,height:.96,depth:2.12},scene);
  playerRoot.visibility=0;
  playerRoot.isPickable=false;
  playerRoot.checkCollisions=false;
  playerRoot.rotationQuaternion=B.Quaternion.Identity();
  trickRoot=new B.TransformNode('Rider visual pivot',scene);
  trickRoot.parent=playerRoot;
  trickRoot.position=V(0,-.5,0);
  riderRoot=new B.TransformNode('Low-poly alpine cartoon rider',scene);
  riderRoot.parent=trickRoot;
  const jacket=mat('Rider glacier jacket','#4d9a87',.68);
  const jacketLight=mat('Rider jacket panels','#bce6cf',.7);
  const darkJacket=mat('Rider jacket shadow','#285e59',.78);
  const pants=mat('Rider technical pants','#293b49',.82);
  const skin=mat('Cartoon rider skin','#e7b88d',.8);
  const helmet=mat('Rider helmet','#f1c96f',.38,.04);
  const visor=mat('Helmet visor','#243c46',.2,.18);
  const rubber=mat('Protective rubber','#19272c',.92);
  const metal=mat('Bike brushed alloy','#aabdc0',.28,.45);
  const orange=mat('Frame orange accent','#e28d51',.48);
  const frameMat=mat('Bike frame pearl','#d6e9df',.4,.2);
  const tireMat=mat('Bike tire rubber','#11191d',.95);
  const rimMat=mat('Bike wheel rim','#c4d4d2',.28,.48);
  const boardMat=mat('Snowboard graphite','#243942',.3,.22);
  const boardTop=mat('Snowboard top','#d5e7e2',.5);

  // Faceted jacket torso, oversized helmet and bold color blocking.
  polyCylinder('Faceted rider torso',riderRoot,[0,1.72,-.04],1.02,.72,.92,jacket,7,[-.12,0,0]);
  polySphere('Rider shoulder shell',riderRoot,[0,2.08,-.02],[.57,.28,.43],jacket,1);
  polySphere('Rider head',riderRoot,[0,2.56,.09],[.37,.42,.34],skin,1);
  polySphere('Low-poly helmet shell',riderRoot,[0,2.72,.03],[.48,.34,.43],helmet,1);
  box('Helmet crown panel',riderRoot,[0,2.94,-.01],[.22,.08,.54],orange);
  box('Goggle strap',riderRoot,[0,2.62,-.04],[.77,.12,.12],rubber);
  box('Goggle lens',riderRoot,[0,2.63,.39],[.55,.16,.07],visor);
  box('Goggle left lens glint',riderRoot,[-.14,2.66,.435],[.12,.025,.012],jacketLight);
  box('Helmet peak',riderRoot,[0,2.51,.43],[.5,.075,.22],helmet);
  polySphere('Left helmet ear pad',riderRoot,[-.43,2.55,.02],[.105,.18,.18],darkJacket,1);
  polySphere('Right helmet ear pad',riderRoot,[.43,2.55,.02],[.105,.18,.18],darkJacket,1);
  box('Neck gaiter',riderRoot,[0,2.22,.12],[.39,.22,.34],orange);
  box('Chest protector',riderRoot,[0,1.73,.38],[.54,.39,.09],jacketLight);
  box('Chest center stripe',riderRoot,[0,1.73,.435],[.07,.3,.025],orange);
  box('Left shoulder patch',riderRoot,[-.44,2.03,.12],[.19,.15,.15],orange);
  box('Right shoulder patch',riderRoot,[.44,2.03,.12],[.19,.15,.15],orange);
  box('Rider backpack',riderRoot,[0,1.76,-.43],[.47,.62,.27],rubber);
  box('Backpack top flap',riderRoot,[0,2.08,-.43],[.38,.14,.29],orange);
  box('Backpack side pocket L',riderRoot,[-.26,1.67,-.45],[.12,.26,.2],darkJacket);
  box('Backpack side pocket R',riderRoot,[.26,1.67,-.45],[.12,.26,.2],darkJacket);

  const armL=new B.TransformNode('Animated left arm pivot',scene);
  armL.parent=riderRoot;armL.position=V(-.37,2.02,.05);
  tube('Low-poly left upper arm',armL,[[0,0,0],[-.14,-.22,.22],[-.18,-.52,.48]],.115,jacket,6);
  polySphere('Left elbow pad',armL,[-.15,-.32,.31],[.15,.14,.16],orange,1);
  polySphere('Left glove',armL,[-.18,-.58,.55],[.15,.13,.17],rubber,1);
  const armR=new B.TransformNode('Animated right arm pivot',scene);
  armR.parent=riderRoot;armR.position=V(.37,2.02,.05);
  tube('Low-poly right upper arm',armR,[[0,0,0],[.14,-.22,.22],[.18,-.52,.48]],.115,jacket,6);
  polySphere('Right elbow pad',armR,[.15,-.32,.31],[.15,.14,.16],orange,1);
  polySphere('Right glove',armR,[.18,-.58,.55],[.15,.13,.17],rubber,1);

  const legL=new B.TransformNode('Animated left leg pivot',scene);
  legL.parent=riderRoot;legL.position=V(-.2,1.24,-.05);
  tube('Low-poly left thigh and shin',legL,[[0,0,0],[-.08,-.34,.19],[-.06,-.78,.34]],.145,pants,6);
  polySphere('Left knee guard',legL,[-.08,-.4,.22],[.16,.17,.15],jacketLight,1);
  const bootL=box('Left boot',legL,[-.07,-.86,.48],[.27,.17,.43],rubber);
  const legR=new B.TransformNode('Animated right leg pivot',scene);
  legR.parent=riderRoot;legR.position=V(.2,1.24,-.05);
  tube('Low-poly right thigh and shin',legR,[[0,0,0],[.08,-.34,.19],[.06,-.78,.34]],.145,pants,6);
  polySphere('Right knee guard',legR,[.08,-.4,.22],[.16,.17,.15],jacketLight,1);
  const bootR=box('Right boot',legR,[.07,-.86,.48],[.27,.17,.43],rubber);
  riderRig={armL,armR,legL,legR,bootL,bootR};


  bikeGroup=new B.TransformNode('Mountain bike assembly',scene);bikeGroup.parent=trickRoot;
  wheelFront=B.MeshBuilder.CreateTorus('Front bicycle tire',{diameter:1.15,thickness:.105,tessellation:28},scene);
  wheelRear=B.MeshBuilder.CreateTorus('Rear bicycle tire',{diameter:1.15,thickness:.105,tessellation:28},scene);
  [wheelFront,wheelRear].forEach((w,i)=>{w.parent=bikeGroup;w.rotation.z=Math.PI/2;w.position=V(0,.62,i===0?1.0:-.86);w.material=tireMat;w.isPickable=false;});
  const rimF=B.MeshBuilder.CreateTorus('Front alloy rim',{diameter:.92,thickness:.032,tessellation:24},scene);
  const rimR=B.MeshBuilder.CreateTorus('Rear alloy rim',{diameter:.92,thickness:.032,tessellation:24},scene);
  [rimF,rimR].forEach((w,i)=>{w.parent=bikeGroup;w.rotation.z=Math.PI/2;w.position=V(0,.62,i===0?1.0:-.86);w.material=rimMat;});
  const hubMat=metal;
  sphere('Front wheel hub',bikeGroup,[0,.62,1],[.18,.18,.18],hubMat);
  sphere('Rear wheel hub',bikeGroup,[0,.62,-.86],[.18,.18,.18],hubMat);
  tube('Bike main frame',bikeGroup,[[0,.62,-.86],[0,1.0,-.2],[0,.62,1.0],[0,.62,-.86]],.055,frameMat);
  tube('Bike seat stay',bikeGroup,[[0,.62,-.86],[0,1.0,-.2]],.045,orange);
  tube('Bike top tube',bikeGroup,[[0,1.0,-.2],[0,1.16,.44]],.05,frameMat);
  tube('Bike down tube',bikeGroup,[[0,.62,1.0],[0,1.16,.44]],.06,orange);
  tube('Bike front fork',bikeGroup,[[0,.62,1.0],[0,1.72,1.16]],.045,metal);
  tube('Bike handlebar',bikeGroup,[[-.43,1.74,1.16],[0,1.74,1.16],[.43,1.74,1.16]],.045,rubber);
  tube('Bike saddle post',bikeGroup,[[0,.99,-.2],[0,1.42,-.3]],.04,metal);
  box('Bike saddle',bikeGroup,[0,1.43,-.34],[.35,.09,.55],rubber);
  sphere('Bike crank',bikeGroup,[0,.58,-.05],[.16,.16,.16],metal);
  tube('Bike pedal left',bikeGroup,[[-.26,.47,-.05],[-.42,.47,-.05]],.045,rubber);
  tube('Bike pedal right',bikeGroup,[[.26,.69,-.05],[.42,.69,-.05]],.045,rubber);

  snowGroup=new B.TransformNode('Snowboard equipment',scene);snowGroup.parent=trickRoot;
  // Board length runs across the rider, perpendicular to the forward travel axis.
  const snowboardBase=B.MeshBuilder.CreateBox('Snowboard composite base',{width:2.22,height:.1,depth:.43},scene);
  snowboardBase.parent=snowGroup;snowboardBase.position=V(0,.13,0);snowboardBase.material=boardMat;
  const snowboardDeck=B.MeshBuilder.CreateBox('Snowboard top sheet',{width:1.92,height:.035,depth:.35},scene);
  snowboardDeck.parent=snowGroup;snowboardDeck.position=V(0,.2,0);snowboardDeck.material=boardTop;
  for(const x of [-1.02,1.02]){
    const tip=B.MeshBuilder.CreateSphere('Snowboard raised tip',{diameter:1,segments:8},scene);
    tip.parent=snowGroup;tip.position=V(x,.17,0);tip.scaling=V(.2,.09,.2);tip.material=boardMat;
  }
  for(const x of [-.2,.2]){
    box('Snowboard binding',snowGroup,[x,.27,0],[.14,.08,.28],orange);
    box('Snowboard binding strap',snowGroup,[x,.32,0],[.22,.035,.055],metal);
  }

  glideGroup=new B.TransformNode('Pair of alpine skis',scene);glideGroup.parent=trickRoot;
  const skiBase=mat('Alpine ski base','#253a43',.34,.18);
  const skiTop=mat('Alpine ski top','#d7e8e0',.42,.12);
  for(const side of [-1,1]){
    box('Alpine ski base '+side,glideGroup,[side*.2,.13,0],[.14,.08,2.34],skiBase);
    box('Alpine ski top sheet '+side,glideGroup,[side*.2,.19,-.02],[.105,.035,2.12],skiTop);
    const tip=B.MeshBuilder.CreateSphere('Alpine ski rounded tip '+side,{diameter:1,segments:8},scene);
    tip.parent=glideGroup;tip.position=V(side*.2,.17,1.12);tip.scaling=V(.07,.07,.19);tip.material=skiTop;
    box('Alpine ski binding '+side,glideGroup,[side*.2,.27,.28],[.14,.08,.3],orange);
  }

  playerMeshes=[riderRoot,bikeGroup,snowGroup,glideGroup];
  [wheelFront,wheelRear,rimF,rimR].forEach(m=>{if(shadowGenerator)shadowGenerator.addShadowCaster(m);});
  setModeVisibility('bike');
}
function setModeVisibility(next) {
  if(!MODES[next])return;
  mode=next;
  const useImportedBike=next==='bike'&&importedBikeLoaded;
  if(bikeGroup)bikeGroup.setEnabled(next==='bike'&&!useImportedBike);
  if(riderRoot)riderRoot.setEnabled(!useImportedBike);
  if(snowGroup)snowGroup.setEnabled(next==='snow');
  if(glideGroup)glideGroup.setEnabled(next==='tour');
  if(importedBikeGroup)importedBikeGroup.setEnabled(useImportedBike);
  if(riderRig.bootL&&riderRig.bootR){
    const snowboardStance=next==='snow';
    riderRig.bootL.position.z=snowboardStance?0:.48;
    riderRig.bootR.position.z=snowboardStance?0:.48;
  }
  document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===next));
  document.querySelectorAll('[data-select-mode]').forEach(b=>b.classList.toggle('selected',b.dataset.selectMode===next));
  $('modeName').textContent=MODES[next].name;
}
async function loadMountainBikerAsset() {
  if(!B.SceneLoader||!B.SceneLoader.ImportMeshAsync) {
    console.warn('Babylon glTF loader unavailable; using procedural rider.');
    return false;
  }
  try {
    const result=await B.SceneLoader.ImportMeshAsync(null,'./vendor/models/','mountain-biker.glb',scene);
    const topLevel=result.meshes.filter(m=>!m.parent||m.parent===scene);
    if(!topLevel.length)throw new Error('GLB model has no root node.');
    importedBikeGroup=new B.TransformNode('Imported CC0 mountain biker',scene);
    importedBikeGroup.parent=trickRoot;
    topLevel.forEach(m=>{m.parent=importedBikeGroup;});
    const renderMeshes=result.meshes.filter(m=>typeof m.getTotalVertices==='function'&&m.getTotalVertices()>0);
    if(!renderMeshes.length)throw new Error('GLB model contains no renderable mesh.');
    let min=V(Infinity,Infinity,Infinity),max=V(-Infinity,-Infinity,-Infinity);
    renderMeshes.forEach(m=>{
      m.isPickable=false;
      m.computeWorldMatrix(true);
      const bb=m.getBoundingInfo().boundingBox;
      min=B.Vector3.Minimize(min,bb.minimumWorld);
      max=B.Vector3.Maximize(max,bb.maximumWorld);
    });
    const modelHeight=Math.max(.01,max.y-min.y);
    const scale=2.12/modelHeight;
    importedBikeGroup.scaling=V(scale,scale,scale);
    importedBikeGroup.position=V(-(min.x+max.x)*.5*scale,-min.y*scale,-(min.z+max.z)*.5*scale);
    renderMeshes.forEach(m=>{
      m.receiveShadows=true;
      if(shadowGenerator)shadowGenerator.addShadowCaster(m);
    });
    importedBikeLoaded=true;
    setModeVisibility(mode);
    console.info('CC0 mountain biker GLB loaded:',renderMeshes.length,'meshes');
    return true;
  } catch(error) {
    console.warn('Mountain biker GLB could not be loaded; using procedural fallback.',error);
    if(importedBikeGroup){importedBikeGroup.dispose(false,true);importedBikeGroup=null;}
    importedBikeLoaded=false;
    setModeVisibility(mode);
    return false;
  }
}
async function loadEnvironmentAssets(){
  if(!B.SceneLoader||!B.SceneLoader.ImportMeshAsync){
    console.warn('glTF loader unavailable; keeping procedural scenery.');
    document.documentElement.dataset.ridgelineEnvironmentAssets='0';
    return 0;
  }
  const specs=[
    ['pine','pine-tree.glb'],['shrub','woodland-shrub.glb'],['stone','river-stone.glb'],
    ['signpost','signpost.glb'],['trailMarker','trail-marker.glb'],['deer','deer.glb'],
    ['fox','red-fox.glb'],['bench','bench.glb'],['cobblestone','market-cobblestone.glb'],
    ['stall','village-market-stall.glb']
  ];
  const loaded=await Promise.allSettled(specs.map(async([key,file])=>{
    const result=await B.SceneLoader.ImportMeshAsync(null,'./vendor/environment/',file,scene);
    const roots=result.meshes.filter(m=>!m.parent||m.parent===scene);
    const renderables=result.meshes.filter(m=>typeof m.getTotalVertices==='function'&&m.getTotalVertices()>0);
    if(!roots.length||!renderables.length)throw new Error(file+' contains no usable meshes.');
    const root=new B.TransformNode('Environment prototype '+key,scene);
    roots.forEach(m=>{m.parent=root;m.isPickable=false;});
    root.setEnabled(false);
    environmentAssets[key]=root;
    return key;
  }));
  loaded.forEach((result,index)=>{
    if(result.status==='fulfilled')environmentAssetCount++;
    else console.warn('Optional CC0 environment asset unavailable:',specs[index][1],result.reason);
  });
  function place(key,name,x,z,scale,yaw=0){
    const prototype=environmentAssets[key];
    if(!prototype)return null;
    const clone=prototype.clone(name,sceneRoot,false);
    if(!clone)return null;
    clone.setEnabled(true);
    clone.position=V(x,terrainHeight(x,z),z);
    clone.scaling=V(scale,scale,scale);
    clone.rotation=V(0,yaw,0);
    const meshes=clone.getChildMeshes(false);
    meshes.forEach(mesh=>{
      mesh.isPickable=false;
      mesh.receiveShadows=true;
      if(shadowGenerator&&meshes.length<180)shadowGenerator.addShadowCaster(mesh);
    });
    return clone;
  }
  // Hero pines add varied silhouettes around the forest edge.
  for(let i=0;i<(isMobile?10:28);i++){
    const z=-980+seeded(i,101)*1570;
    const side=i%2===0?1:-1;
    const x=routeX(z)+side*(78+seeded(i,102)*135);
    place('pine','CC0 alpine pine '+i,x,z,1.85+seeded(i,103)*.5,seeded(i,104)*TAU);
  }
  // Shrubs and river stones give the trail shoulders a less repetitive profile.
  for(let i=0;i<(isMobile?18:42);i++){
    const z=-980+seeded(i,111)*2570,side=i%2===0?1:-1;
    const x=routeX(z)+side*(18+seeded(i,112)*42);
    place('shrub','CC0 woodland shrub '+i,x,z,.78+seeded(i,113)*.48,seeded(i,114)*TAU);
  }
  for(let i=0;i<(isMobile?10:24);i++){
    const z=-880+seeded(i,121)*2480,side=i%2===0?1:-1;
    const x=routeX(z)+side*(17+seeded(i,122)*28);
    place('stone','CC0 river stone '+i,x,z,.8+seeded(i,123)*1.15,seeded(i,124)*TAU);
  }
  // Field markers and signposts make the four-region exploration structure readable.
  DISCOVERY_POINTS.forEach((point,i)=>{
    const side=i%2===0?1:-1;
    const x=routeX(point.z)+point.offset+side*8;
    place('trailMarker','CC0 field marker '+i,x,point.z,1,Math.atan2(routeX(point.z+2)-routeX(point.z-2),4));
  });
  [-1370,-760,-110,520,1090,1510].forEach((z,i)=>{
    const x=routeX(z)+(i%2===0?1:-1)*31;
    place('signpost','CC0 region sign '+i,x,z,1.05,Math.atan2(routeX(z+2)-routeX(z-2),4));
  });
  // Quiet, static wildlife silhouettes are placed away from the travel line.
  for(let i=0;i<(isMobile?1:3);i++){
    const z=-880+i*185,x=routeX(z)+(i%2===0?1:-1)*185;
    place('deer','CC0 deer scenery '+i,x,z,.72,Math.PI+i*.7);
  }
  for(let i=0;i<(isMobile?1:2);i++){
    const z=-620+i*245,x=routeX(z)+(i%2===0?-1:1)*165;
    place('fox','CC0 red fox scenery '+i,x,z,1.05,i*.9);
  }
  [-1180,-620,-60,500,1060,1560].forEach((z,i)=>{
    const x=routeX(z)+(i%2===0?1:-1)*67;
    place('bench','CC0 lookout bench '+i,x,z,1.05,Math.PI+(i%2)*.18);
  });
  // A compact cobblestone forecourt and market stalls give the village a focal point.
  const villageZ=1580,villageX=routeX(villageZ)+62;
  if(environmentAssets.cobblestone){
    for(let gx=-1;gx<=1;gx++)for(let gz=-1;gz<=1;gz++){
      place('cobblestone','Village cobblestone '+gx+' '+gz,villageX+gx*2.35,villageZ+gz*2.35,.98,0);
    }
  }
  if(environmentAssets.stall){
    for(let i=0;i<3;i++)place('stall','Village market stall '+i,villageX+(i-1)*7,villageZ+9,1.05,Math.PI);
  }
  document.documentElement.dataset.ridgelineEnvironmentAssets=String(environmentAssetCount);
  console.info('CC0 environment model groups loaded:',environmentAssetCount,'of',specs.length);
  return environmentAssetCount;
}

function makeSkyDome() {
  const texture=new B.DynamicTexture('Alpine sky gradient',{width:1024,height:512},scene,false);
  const c=texture.getContext();
  const gradient=c.createLinearGradient(0,0,0,512);
  gradient.addColorStop(0,'#4f8098');
  gradient.addColorStop(.48,'#9dbbc4');
  gradient.addColorStop(.78,'#d9d8c9');
  gradient.addColorStop(1,'#f0e4cf');
  c.fillStyle=gradient;c.fillRect(0,0,1024,512);
  c.fillStyle='rgba(255,247,218,.16)';
  for(let i=0;i<7;i++){
    const x=90+i*142,y=105+(i%3)*45;
    c.beginPath();c.ellipse(x,y,65+(i%2)*28,12+(i%3)*7,0,0,TAU);c.fill();
  }
  texture.update(false);
  const skyMat=new B.StandardMaterial('Alpine sky material',scene);
  skyMat.diffuseTexture=texture;skyMat.emissiveTexture=texture;
  skyMat.disableLighting=true;skyMat.backFaceCulling=false;
  skyMat.specularColor=B.Color3.Black();
  const dome=B.MeshBuilder.CreateSphere('Alpine sky dome',{diameter:7800,segments:24},scene);
  dome.material=skyMat;dome.isPickable=false;dome.infiniteDistance=true;
  dome.renderingGroupId=0;
  const cloudMat=mat('Alpine soft cloud','#edf4f0',1);
  cloudMat.emissiveColor=C('#d9e6e2');
  cloudMat.alpha=.76;
  for(let i=0;i<(isMobile?8:14);i++){
    const cloud=new B.TransformNode('Alpine cloud cluster '+i,scene);
    cloud.position=V(-1750+(i%7)*560,285+(i%4)*46,-1600+Math.floor(i/7)*1900);
    const count=3+(i%3);
    for(let j=0;j<count;j++){
      polySphere('Cloud puff '+i+'-'+j,cloud,[(j-(count-1)/2)*18,(j%2)*5,Math.sin(j*2)*8],[24+(j%2)*9,7+(j%3)*3,11+(j%2)*5],cloudMat,1);
    }
    cloudNodes.push(cloud);
  }
}
function makeDiscoveryBeacons() {
  const glow=mat('Discovery beacon light','#94e6c0',.2,.15);
  glow.emissiveColor=C('#5ce4a5');
  const metalBase=mat('Discovery beacon base','#4a6463',.4,.28);
  DISCOVERY_POINTS.forEach((point,i)=>{
    const root=new B.TransformNode('Discovery marker '+point.id,scene);
    root.parent=sceneRoot;
    root.position=V(routeX(point.z)+point.offset,terrainHeight(routeX(point.z)+point.offset,point.z),point.z);
    const base=B.MeshBuilder.CreateCylinder('Discovery plinth '+i,{height:.5,diameter:2.8,tessellation:8},scene);
    base.parent=root;base.position.y=.25;base.material=metalBase;base.isPickable=false;
    const pillar=B.MeshBuilder.CreateCylinder('Discovery beacon pillar '+i,{height:3.2,diameterTop:.18,diameterBottom:.38,tessellation:6},scene);
    pillar.parent=root;pillar.position.y=2.05;pillar.material=glow;pillar.isPickable=false;
    const ring=B.MeshBuilder.CreateTorus('Discovery halo '+i,{diameter:3.6,thickness:.16,tessellation:24},scene);
    ring.parent=root;ring.position.y=3.55;ring.rotation.x=Math.PI/2;ring.material=glow;ring.isPickable=false;
    const cap=B.MeshBuilder.CreateIcoSphere('Discovery crystal '+i,{radius:.42,subdivisions:1,flat:true},scene);
    cap.parent=root;cap.position.y=4.15;cap.material=glow;cap.isPickable=false;
    point.root=root;point.ring=ring;point.material=glow;
  });
}
function regionForPosition(z) {
  if(z < -1030) return '冰川高地';
  if(z < -280) return '针叶林谷';
  if(z < 650) return '高山草甸';
  return '冰湖山谷';
}
function updateDiscoveries() {
  for(const point of DISCOVERY_POINTS){
    if(discoveriesFound.has(point.id))continue;
    const dx=playerPosition.x-(routeX(point.z)+point.offset);
    const dz=playerPosition.z-point.z;
    if(dx*dx+dz*dz<26*26){
      discoveriesFound.add(point.id);
      playDiscoverySound();
      score+=500;
      if(!expeditionProfile.discovered.includes(point.id)){
        expeditionProfile.discovered.push(point.id);
        expeditionProfile.xp+=500;
        saveExpeditionProfile();
      }
      if(point.ring){
        point.ring.material=materials['Discovery beacon found']||(materials['Discovery beacon found']=mat('Discovery beacon found','#f5d58f',.2,.18));
        point.ring.material.emissiveColor=C('#f3bf62');
      }
      if(discoveriesFound.size===DISCOVERY_POINTS.length){
        setToast('阿尔卑斯远征完成 · 已记录全部十二处景点');
        if(activityMode==='free')completeRun();
      }else{
        setToast('发现景点：'+point.name+' · +500 分');
      }
    }
  }
}
function updateWorldEnvironment(dt) {
  if(!scene||!sunLight||!ambientLight)return;
  const cycle=(sceneTime%300)/300*TAU;
  const daylight=clamp(.54+Math.sin(cycle-Math.PI*.35)*.38,.16,.98);
  const warm=clamp((.48-daylight)*1.7,0,.65);
  sunLight.direction=V(-.42,-Math.max(.25,daylight),.32);
  sunLight.intensity=.65+daylight*1.45;
  sunLight.diffuse=B.Color3.Lerp(C('#f4b987'),C('#fff2dc'),1-warm);
  ambientLight.intensity=.38+daylight*.48;
  ambientLight.diffuse=B.Color3.Lerp(C('#8199b1'),C('#e2eeeb'),daylight);
  const fog=B.Color3.Lerp(C('#718b9c'),C('#b9cbd0'),daylight);
  scene.fogColor=fog;
  scene.clearColor=new B.Color4(fog.r,fog.g,fog.b,1);
  for(let i=0;i<cloudNodes.length;i++){
    const cloud=cloudNodes[i];
    cloud.position.x+=dt*(1.6+(i%4)*.35);
    if(cloud.position.x>2250)cloud.position.x=-2250;
  }
}
function buildScene() {
  scene=new B.Scene(engine);
  physicsEnabled=false;
  if(havokInstance&&B.HavokPlugin&&B.PhysicsAggregate&&B.PhysicsShapeType){
    try{
      const havokPlugin=new B.HavokPlugin(true,havokInstance);
      scene.enablePhysics(V(0,-9.81,0),havokPlugin);
      physicsEnabled=true;
    }catch(physicsInitError){
      console.warn('Havok unavailable; enabling the compatible arcade controller.',physicsInitError);
      physicsEnabled=false;
    }
  }
  scene.clearColor=new B.Color4(.58,.76,.84,1);
  scene.fogMode=B.Scene.FOGMODE_EXP2;
  scene.fogDensity=.00023;
  scene.fogColor=C('#b8cbd0');
  scene.ambientColor=C('#667a7a');
  scene.imageProcessingConfiguration.toneMappingEnabled=true;
  scene.imageProcessingConfiguration.toneMappingType=B.ImageProcessingConfiguration.TONEMAPPING_ACES;
  scene.imageProcessingConfiguration.exposure=1.15;
  scene.imageProcessingConfiguration.contrast=1.12;
  makeSkyDome();

  ambientLight=new B.HemisphericLight('Alpine ambient',V(0,1,0),scene);
  ambientLight.intensity=.78;
  ambientLight.diffuse=C('#dce9e8');ambientLight.groundColor=C('#59665d');
  sunLight=new B.DirectionalLight('Alpine sun',V(-.48,-1,.34),scene);
  sunLight.position=V(380,650,-480);sunLight.intensity=2.05;sunLight.diffuse=C('#fff0d7');
  if(B.ShadowGenerator){
    shadowGenerator=new B.ShadowGenerator(isMobile?1024:2048,sunLight);
    shadowGenerator.useBlurExponentialShadowMap=true;
    shadowGenerator.blurKernel=16;
    shadowGenerator.bias=.0005;
  }
  camera=new B.UniversalCamera('Third person chase camera',V(0,170,START_Z-100),scene);
  camera.fov=.84;camera.minZ=.15;camera.maxZ=6500;
  camera.setTarget(V(0,80,START_Z+8));
  camera.inputs.clear();
  sceneRoot=new B.TransformNode('World structures',scene);
  const terrain=makeTerrain();
  if(physicsEnabled){
    try{terrainPhysics=new B.PhysicsAggregate(terrain,B.PhysicsShapeType.MESH,{mass:0,friction:.94,restitution:0},scene);}
    catch(terrainPhysicsError){console.warn('Terrain collider fallback:',terrainPhysicsError);physicsEnabled=false;}
  }
  makeTrail();
  makeForest();
  makeHutsAndRidges();
  makePanoramaCableway();
  makeAlpineBridge();
  makeCheckpoints();
  makeDiscoveryBeacons();
  makeCharacter();
  if(physicsEnabled){
    try{
      playerPhysics=new B.PhysicsAggregate(playerRoot,B.PhysicsShapeType.BOX,{mass:82,friction:.88,restitution:.025},scene);
      // Let explicit respawns update the body from the mesh transform.
      playerPhysics.body.disablePreStep=false;
      playerPhysics.body.setAngularDamping(2.2);
      playerPhysics.body.setLinearDamping(.16);
    }catch(playerPhysicsError){console.warn('Vehicle collider fallback:',playerPhysicsError);playerPhysics=null;physicsEnabled=false;}
  }
  if(shadowGenerator){
    for(const m of playerMeshes){
      if(m.getChildMeshes) m.getChildMeshes().forEach(x=>shadowGenerator.addShadowCaster(x));
    }
  }
  terrain.receiveShadows=true;
  try{
    if(B.DefaultRenderingPipeline){
      renderingPipeline=new B.DefaultRenderingPipeline('RIDGELINE cinematic post FX',true,scene,[camera]);
      renderingPipeline.fxaaEnabled=true;
      renderingPipeline.bloomEnabled=!isMobile;
      renderingPipeline.bloomThreshold=.86;
      renderingPipeline.bloomWeight=.16;
      renderingPipeline.bloomKernel=48;
      renderingPipeline.imageProcessingEnabled=false;
      if(renderingPipeline.sharpenEnabled!==undefined)renderingPipeline.sharpenEnabled=!isMobile;
    }
  }catch(postError){console.warn('Post-processing fallback:',postError);}
  if(scene.performancePriority!==undefined&&B.ScenePerformancePriority)scene.performancePriority=B.ScenePerformancePriority.Intermediate;
  return scene;
}
function setToast(message) {
  $('toast').textContent=message;
  $('toast').classList.add('show');
  toastTimer=1.85;
}
function fmtTime(t) {
  const m=Math.floor(t/60),s=(t%60).toFixed(1).padStart(4,'0');
  return String(m).padStart(2,'0')+':'+s;
}
function getNextDiscovery() {
  let nearest=null;
  for(const point of DISCOVERY_POINTS){
    if(discoveriesFound.has(point.id))continue;
    const dx=routeX(point.z)+point.offset-playerPosition.x;
    const dz=point.z-playerPosition.z;
    const distance=Math.hypot(dx,dz);
    if(!nearest||distance<nearest.distance)nearest={point,dx,dz,distance};
  }
  return nearest;
}
function renderJournal() {
  const entries=$('journalEntries');
  if(!entries)return;
  entries.innerHTML='';
  const rank=expeditionRank();
  const profile=$('journalProfile');
  if(profile){
    profile.innerHTML='<div class="expedition-rank"><span>远征等级</span><strong>LV '+rank.level+' · '+rank.name+'</strong></div><div class="expedition-xp"><i style="width:'+Math.round(rank.progress*100)+'%"></i></div><small>累计经验 '+expeditionProfile.xp.toLocaleString('zh-CN')+' XP · 距离下一级 '+rank.next+' XP</small>';
  }
  DISCOVERY_POINTS.forEach((point,index)=>{
    const found=discoveriesFound.has(point.id);
    const row=document.createElement('div');
    row.className='journal-entry'+(found?' found':'');
    const number=document.createElement('b');
    number.textContent=String(index+1).padStart(2,'0');
    const info=document.createElement('span');
    const name=document.createElement('strong');
    name.textContent=point.name;
    const region=document.createElement('small');
    region.textContent=point.region+' · '+point.detail;
    info.append(name,region);
    const status=document.createElement('em');
    status.textContent=found?'已发现':'待探索';
    row.append(number,info,status);
    entries.appendChild(row);
  });
  $('journalProgress').textContent='本次旅程 '+discoveriesFound.size+' / '+DISCOVERY_POINTS.length+' 处观察点已记录 · 累计 '+expeditionProfile.discovered.length+' / '+DISCOVERY_POINTS.length;
}
function mapCoordinates(z,x){
  return {x:clamp(180+x*.17,22,338),y:24+((z-START_Z)/(FINISH_Z-START_Z))*412};
}
function renderWorldMap(){
  const route=$('mapRoute'),markers=$('mapMarkers'),player=$('mapPlayerMarker');
  if(!route||!markers||!player)return;
  const routePoints=[];
  for(let i=0;i<=80;i++){
    const z=START_Z+(FINISH_Z-START_Z)*i/80;
    const p=mapCoordinates(z,routeX(z));
    routePoints.push((i?'L':'M')+p.x.toFixed(1)+' '+p.y.toFixed(1));
  }
  route.setAttribute('d',routePoints.join(' '));
  markers.innerHTML='';
  const ns='http://www.w3.org/2000/svg';
  DISCOVERY_POINTS.forEach((point,index)=>{
    const p=mapCoordinates(point.z,routeX(point.z)+point.offset);
    const found=expeditionProfile.discovered.includes(point.id);
    const group=document.createElementNS(ns,'g');
    group.setAttribute('class','map-marker'+(found?' found':''));
    const circle=document.createElementNS(ns,'circle');
    circle.setAttribute('cx',p.x);circle.setAttribute('cy',p.y);circle.setAttribute('r',found?'7':'5');
    const label=document.createElementNS(ns,'text');
    label.setAttribute('x',p.x);label.setAttribute('y',p.y+3.2);label.textContent=String(index+1);
    const title=document.createElementNS(ns,'title');title.textContent=point.name+(found?' · 已记录':' · 待探索');
    group.append(circle,label,title);markers.appendChild(group);
  });
  const current=mapCoordinates(playerPosition.z,playerPosition.x);
  player.setAttribute('transform','translate('+current.x+' '+current.y+')');
  const region=regionForPosition(playerPosition.z);
  $('mapCurrentRegion').textContent='当前位置：'+region;
  const rank=expeditionRank();
  $('mapRank').textContent='LV '+rank.level+' · '+rank.name;
  $('mapProgress').textContent=expeditionProfile.discovered.length+' / '+DISCOVERY_POINTS.length+' 处地点已永久记录';
  const list=$('mapRegionList');list.innerHTML='';
  WORLD_REGIONS.forEach(item=>{
    const total=DISCOVERY_POINTS.filter(p=>p.region===item.name).length;
    const done=DISCOVERY_POINTS.filter(p=>p.region===item.name&&expeditionProfile.discovered.includes(p.id)).length;
    const row=document.createElement('div');
    row.className='map-region-item'+(item.name===region?' current':'');
    const name=document.createElement('strong');name.textContent=item.name;
    const detail=document.createElement('small');detail.textContent=item.detail;
    const count=document.createElement('b');count.textContent=done+' / '+total;
    row.append(name,detail,count);list.appendChild(row);
  });
  $('mapCurrentLocation').textContent='当前旅程 '+discoveriesFound.size+' / '+DISCOVERY_POINTS.length+' · 累计经验 '+expeditionProfile.xp.toLocaleString('zh-CN')+' XP';
}
function openWorldMap(){
  if(state!=='playing')return;
  mapReturnState=state;stopPlayerMotion();state='map';renderWorldMap();$('worldMapScreen').classList.remove('hidden');
}
function closeWorldMap(){
  if(state!=='map')return;
  stopPlayerMotion();state=mapReturnState==='playing'?'playing':'paused';$('worldMapScreen').classList.add('hidden');
}
function clearDrivingInput() {
  Object.keys(input).forEach(k=>{if(k!=='stick')input[k]=false;});
  input.stick=0;
  activePointers.clear();
  if($('stickKnob'))$('stickKnob').style.left='50%';
  document.querySelectorAll('.control-button').forEach(b=>b.classList.remove('pressed'));
}
function stopPlayerMotion() {
  clearDrivingInput();
  if(playerPhysics){
    playerPhysics.body.setLinearVelocity(V(0,0,0));
    playerPhysics.body.setAngularVelocity(V(0,0,0));
  }
}
function openJournal() {
  if(state!=='playing')return;
  journalReturnState=state;
  stopPlayerMotion();
  state='journal';
  renderJournal();
  $('journalScreen').classList.remove('hidden');
}
function closeJournal() {
  if(state!=='journal')return;
  stopPlayerMotion();
  state=journalReturnState==='playing'?'playing':'paused';
  $('journalScreen').classList.add('hidden');
}

function updateHud() {
  $('timeValue').textContent=fmtTime(elapsed);
  $('speedValue').textContent=String(Math.round(Math.abs(speed)*3.6));
  $('scoreValue').textContent=Math.floor(score).toLocaleString('zh-CN');
  $('checkpointValue').textContent='路线节点 '+checkpointIndex+' / 6';
  if($('discoveryValue'))$('discoveryValue').textContent='观察点 '+discoveriesFound.size+' / '+DISCOVERY_POINTS.length;
  const currentRegion=regionForPosition(playerPosition.z);
  if($('regionValue'))$('regionValue').textContent=currentRegion;
  if(activeRegion&&currentRegion!==activeRegion&&state==='playing'){
    playDiscoverySound();setToast('进入新区域：'+currentRegion);
  }
  activeRegion=currentRegion;
  if($('activityValue'))$('activityValue').textContent=activityMode==='free'?'自由探索':'山谷巡游';
  const next=getNextDiscovery();
  if($('objectiveValue')){
    $('objectiveValue').textContent=next?'下一站：'+next.point.name:'山谷图鉴已完成';
  }
  if($('objectiveDistance')){
    if(next){
      const side=Math.abs(next.dx)<12?'前方':next.dx<0?'左侧':'右侧';
      $('objectiveDistance').textContent=side+' · '+Math.round(next.distance)+' m';
    }else $('objectiveDistance').textContent='6 / 6 已发现';
  }
  const progress=activityMode==='route'?clamp((playerPosition.z-START_Z)/(FINISH_Z-START_Z)*100,0,100):discoveriesFound.size/DISCOVERY_POINTS.length*100;
  $('progressFill').style.width=progress+'%';
}
function resetRun() {
  elapsed=0;score=0;checkpointIndex=0;heading=0;speed=0;
  discoveriesFound.clear();
  for(const point of DISCOVERY_POINTS)if(point.ring)point.ring.material=materials['Discovery beacon light'];
  playerPosition.x=routeX(START_Z);playerPosition.z=START_Z;
  activeRegion=regionForPosition(START_Z);
  trickRoot.rotation.set(0,0,0);
  playerRoot.position.copyFrom(V(playerPosition.x,terrainHeight(playerPosition.x,START_Z)+.5,START_Z));
  playerRoot.rotationQuaternion=B.Quaternion.Identity();
  if(playerPhysics){
    playerPhysics.body.setLinearVelocity(V(0,0,0));
    playerPhysics.body.setAngularVelocity(V(0,0,0));
    playerPhysics.body.setAngularDamping(2.2);
    playerPhysics.body.setLinearDamping(.16);
  }
  Object.keys(input).forEach(k=>{if(k!=='stick')input[k]=false;});
  activePointers.clear();input.stick=0;boostToastShown=false;
  updateHud();
}
function startGame() {
  initAudio();playUiSound();
  activityMode=selectedActivity;
  resetRun();
  setModeVisibility(selectedMode);
  state='playing';
  $('menuScreen').classList.add('hidden');
  $('pauseScreen').classList.add('hidden');
  $('finishScreen').classList.add('hidden');
  $('journalScreen').classList.add('hidden');$('worldMapScreen').classList.add('hidden');
  $('hud').classList.remove('hidden');
  setToast('出发 · 探索阿尔卑斯山谷');
}
function pauseGame() {
  playUiSound();
  if(state!=='playing')return;
  stopPlayerMotion();
  state='paused';$('pauseScreen').classList.remove('hidden');
}
function resumeGame() {
  playUiSound();
  if(state!=='paused')return;
  state='playing';$('pauseScreen').classList.add('hidden');
}
function returnToMenu() {
  state='menu';$('hud').classList.add('hidden');
  $('pauseScreen').classList.add('hidden');$('finishScreen').classList.add('hidden');
  $('journalScreen').classList.add('hidden');$('worldMapScreen').classList.add('hidden');
  $('menuScreen').classList.remove('hidden');
  resetRun();
}
function completeRun() {
  state='finished';
  let best=0;
  try{
    const key='ridgeline-babylon-best';
    const old=Number(localStorage.getItem(key)||0);
    best=old&&old<elapsed?old:elapsed;
    localStorage.setItem(key,String(best));
  }catch(e){best=elapsed;}
  $('finalTime').textContent=fmtTime(elapsed);
  $('finalScore').textContent=Math.floor(score).toLocaleString('zh-CN');
  $('bestTime').textContent=fmtTime(best);
  $('finishScreen').classList.remove('hidden');
}
function inputSteer() {
  return clamp((input.right?1:0)-(input.left?1:0)+input.stick,-1,1);
}
function updatePlayer(dt) {
  const cfg=MODES[mode],steer=inputSteer();
  const forward=input.forward&&!input.reverse;
  const reverse=input.reverse&&!input.forward;
  const boosting=input.boost;
  if(forward)speed+=cfg.accel*(boosting?1.55:1)*dt;
  else if(reverse)speed-=cfg.accel*.58*dt;
  else speed*=Math.exp(-.42*dt);
  if(boosting&&!forward&&speed>0)speed+=cfg.accel*.2*dt;
  speed=clamp(speed,-5,cfg.max);
  const yawRate=steer*cfg.turn*(.35+Math.min(Math.abs(speed)/20,.75));
  heading+=yawRate*dt;
  const fx=Math.sin(heading),fz=Math.cos(heading);

  // Havok owns the vehicle body. The controller requests velocity while collisions,
  // gravity and terrain contact are resolved by the physics engine.
  if(playerPhysics){
    const current=playerPhysics.body.getLinearVelocity();
    const blend=1-Math.exp(-dt*(boosting?8.0:5.0));
    const targetX=fx*speed,targetZ=fz*speed;
    playerPhysics.body.setLinearVelocity(V(lerp(current.x,targetX,blend),current.y,lerp(current.z,targetZ,blend)));
    playerPhysics.body.setAngularVelocity(V(0,yawRate,0));
  }else{
    // Fallback for browsers where the local WASM runtime cannot initialize.
    playerPosition.x=clamp(playerRoot.position.x+fx*speed*dt,-1880,1880);
    playerPosition.z=clamp(playerRoot.position.z+fz*speed*dt,-1900,1900);
    playerRoot.position.copyFrom(V(playerPosition.x,terrainHeight(playerPosition.x,playerPosition.z)+.5,playerPosition.z));
    playerRoot.rotationQuaternion=B.Quaternion.RotationYawPitchRoll(heading,0,0);
  }

  playerPosition.x=playerRoot.position.x;
  playerPosition.z=playerRoot.position.z;
  if(Math.abs(playerPosition.x-routeX(playerPosition.z))>30)speed*=Math.exp(-.95*dt);
  if(activityMode==='route'&&playerPosition.z>=FINISH_Z)completeRun();
  if(activityMode==='free'){
    if(Math.abs(playerPosition.x)>1940||playerPosition.z<START_Z-80||playerPosition.z>FINISH_Z+450){
      speed*=Math.exp(-2.4*dt);
    }
  }

  while(activityMode==='route'&&checkpointIndex<CHECKPOINT_Z.length&&playerPosition.z>=CHECKPOINT_Z[checkpointIndex]){
    checkpointIndex++;score+=250;setToast('到达观景标记 '+checkpointIndex+' / 6 · +250 分');
  }
  const ground=terrainHeight(playerPosition.x,playerPosition.z);
  trickRoot.rotation.set(0,0,-steer*.045);
  riderRoot.position.y=Math.sin(sceneTime*8)*Math.min(.018,Math.abs(speed)*.0007);
  if(riderRig.armL&&riderRig.armR){
    const rideCycle=sceneTime*(2.2+Math.abs(speed)*.16);
    riderRig.armL.rotation.x=Math.sin(rideCycle)*.045;
    riderRig.armR.rotation.x=-Math.sin(rideCycle)*.045;
    riderRig.armL.rotation.y=mode==='bike'?-steer*.12:(mode==='snow'?-0.95:-0.32-steer*.06);
    riderRig.armR.rotation.y=mode==='bike'?-steer*.12:(mode==='snow'?0.95:0.32+steer*.06);
    riderRig.armL.rotation.z=mode==='bike'?0:mode==='snow'?.02:-.24;
    riderRig.armR.rotation.z=mode==='bike'?0:mode==='snow'?.02:.24;
    riderRig.legL.rotation.x=mode==='bike'?Math.sin(rideCycle)*.18:0;
    riderRig.legR.rotation.x=mode==='bike'?Math.sin(rideCycle+Math.PI)*.18:0;
  }
  if(wheelFront&&mode==='bike'){
    const roll=speed*dt/.575;
    wheelFront.rotate(B.Axis.X,roll,B.Space.LOCAL);
    wheelRear.rotate(B.Axis.X,roll,B.Space.LOCAL);
  }
  const camOffset=V(-Math.sin(heading)*13,7.5,-Math.cos(heading)*15);
  const desired=playerRoot.position.add(camOffset);
  camera.position=B.Vector3.Lerp(camera.position,desired,1-Math.exp(-dt*3.4));
  const look=playerRoot.position.add(V(Math.sin(heading)*3,1.8,Math.cos(heading)*5));
  camera.setTarget(look);
  updateDiscoveries();
  updateHud();
}
function bindHold(button,key) {
  const press=e=>{
    e.preventDefault();
    activePointers.set(e.pointerId,key);input[key]=true;button.classList.add('pressed');
    try{button.setPointerCapture(e.pointerId);}catch(_){}
  };
  const release=e=>{
    if(activePointers.get(e.pointerId)!==key)return;
    activePointers.delete(e.pointerId);
    input[key]=Array.from(activePointers.values()).includes(key);
    button.classList.toggle('pressed',input[key]);
  };
  button.addEventListener('pointerdown',press);
  button.addEventListener('pointerup',release);
  button.addEventListener('pointercancel',release);
  button.addEventListener('lostpointercapture',release);
  button.addEventListener('contextmenu',e=>e.preventDefault());
}
function setupControls() {
  window.addEventListener('keydown',e=>{
    const k=e.key.toLowerCase();
    if(['arrowup','arrowdown','arrowleft','arrowright'].includes(k))e.preventDefault();
    if(k==='a'||k==='arrowleft')input.left=true;
    if(k==='d'||k==='arrowright')input.right=true;
    if(k==='w'||k==='arrowup')input.forward=true;
    if(k==='s'||k==='arrowdown')input.reverse=true;
    if(k==='shift')input.boost=true;
    if((k==='p'||k==='escape')&&!e.repeat){if(state==='playing')pauseGame();else if(state==='paused')resumeGame();else if(state==='journal')closeJournal();else if(state==='map')closeWorldMap();}
    if(k==='1'||k==='2'||k==='3'){
      selectedMode=k==='1'?'bike':k==='2'?'snow':'tour';
      if(state==='playing')setModeVisibility(selectedMode);
    }
  },{passive:false});
  window.addEventListener('keyup',e=>{
    const k=e.key.toLowerCase();
    if(k==='a'||k==='arrowleft')input.left=false;
    if(k==='d'||k==='arrowright')input.right=false;
    if(k==='w'||k==='arrowup')input.forward=false;
    if(k==='s'||k==='arrowdown')input.reverse=false;
    if(k==='shift')input.boost=false;
  });
  window.addEventListener('blur',()=>{
    Object.keys(input).forEach(k=>{if(k!=='stick')input[k]=false;});
    activePointers.clear();input.stick=0;stickPointer=null;
  });
  $('startButton').addEventListener('click',startGame);
  $('soundButton').addEventListener('click',toggleSound);
  $('pauseButton').addEventListener('click',pauseGame);
  $('journalButton').addEventListener('click',openJournal);
  $('journalCloseButton').addEventListener('click',closeJournal);
  $('mapButton').addEventListener('click',openWorldMap);
  $('mapCloseButton').addEventListener('click',closeWorldMap);
  $('resumeButton').addEventListener('click',resumeGame);
  $('restartButton').addEventListener('click',startGame);
  $('againButton').addEventListener('click',startGame);
  $('menuButton').addEventListener('click',returnToMenu);
  $('finishMenuButton').addEventListener('click',returnToMenu);
  document.querySelectorAll('[data-select-mode]').forEach(b=>b.addEventListener('click',()=>{
    playUiSound();
    selectedMode=b.dataset.selectMode;
    document.querySelectorAll('[data-select-mode]').forEach(x=>x.classList.toggle('selected',x===b));
  }));
  document.querySelectorAll('[data-activity]').forEach(b=>b.addEventListener('click',()=>{
    selectedActivity=b.dataset.activity;
    document.querySelectorAll('[data-activity]').forEach(x=>x.classList.toggle('selected',x===b));
  }));
  document.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>{
    playUiSound();
    selectedMode=b.dataset.mode;
    setModeVisibility(selectedMode);
  }));
  bindHold($('forwardBtn'),'forward');
  bindHold($('reverseBtn'),'reverse');
  bindHold($('boostBtn'),'boost');
  const base=$('stickBase'),knob=$('stickKnob');
  const move=e=>{
    const r=base.getBoundingClientRect(),dx=e.clientX-(r.left+r.width/2),max=r.width*.34;
    input.stick=clamp(dx/max,-1,1);
    knob.style.left='calc(50% + '+clamp(dx,-max,max)+'px)';
  };
  base.addEventListener('pointerdown',e=>{
    e.preventDefault();stickPointer=e.pointerId;
    try{base.setPointerCapture(e.pointerId);}catch(_){}
    move(e);
  });
  base.addEventListener('pointermove',e=>{if(e.pointerId===stickPointer)move(e);});
  const end=e=>{
    if(e.pointerId!==stickPointer)return;
    stickPointer=null;input.stick=0;knob.style.left='50%';
  };
  base.addEventListener('pointerup',end);
  base.addEventListener('pointercancel',end);
  base.addEventListener('lostpointercapture',end);
}
function showError(error) {
  console.error(error);
  $('bootScreen').classList.add('hidden');
  $('errorScreen').classList.remove('hidden');
  const msg=error&&error.stack?error.stack:(error&&error.message?error.message:String(error));
  $('errorText').textContent=msg.slice(0,1100);
}
async function boot() {
  try {
    if(!B)throw new Error('本地 Babylon.js 引擎未加载：请确认 vendor/babylon.js 已发布。');
    if(!B.Engine.IsSupported)throw new Error('当前浏览器没有可用的 WebGL 图形加速，请在浏览器设置中启用硬件加速。');
    $('bootText').textContent='初始化 Babylon.js 与本地 Havok 物理…';
    if(typeof window.HavokPhysics==='function'&&B.HavokPlugin){
      try{
        havokInstance=await window.HavokPhysics({locateFile:(file)=>new URL('./vendor/'+file,window.location.href).href});
      }catch(havokError){havokInstance=null;console.warn('Havok WASM unavailable; using fallback movement.',havokError);}
    }else{
      havokInstance=null;
      console.warn('Havok module unavailable; using fallback movement.');
    }
    engine=new B.Engine(canvas,true,{
      preserveDrawingBuffer:false,
      stencil:true,
      antialias:true,
      powerPreference:'high-performance',
      disableWebGL2Support:false,
      adaptToDeviceRatio:true
    },true);
    engine.setHardwareScalingLevel(isMobile?1.15:1);
    $('bootText').textContent='生成阿尔卑斯山脉与连续雪道…';
    buildScene();
    $('bootText').textContent='加载授权 3D 山地车手模型…';
    await loadMountainBikerAsset();
    $('bootText').textContent='加载 CC0 山林、溪石与山谷建筑…';
    await loadEnvironmentAssets();
    $('runtimeStatus').textContent=(physicsEnabled?'Havok 物理已启用':'兼容运动控制已启用')+' · '+(importedBikeLoaded?'授权 3D 车手模型已加载':'程序化角色备用模型')+' · '+environmentAssetCount+' 组环境模型';
    document.documentElement.dataset.ridgelineCharacter=importedBikeLoaded?'cc0-glb':'procedural-fallback';
    document.documentElement.dataset.ridgelinePhysics=physicsEnabled?'havok':'fallback';
    setupControls();
    resetRun();
    $('bootText').textContent='完成角色模型、光照与碰撞路线…';
    state='menu';
    $('bootScreen').classList.add('hidden');
    $('menuScreen').classList.remove('hidden');
    document.documentElement.dataset.ridgelineReady='true';
    engine.runRenderLoop(()=>{
      const now=performance.now();
      const dt=lastFrame?Math.min((now-lastFrame)/1000,.05):0;
      lastFrame=now;sceneTime+=dt;
      if(state==='playing') {
        elapsed+=dt;
        updatePlayer(dt);
      } else if(playerRoot&&camera) {
        const ground=terrainHeight(playerPosition.x,playerPosition.z);
        const camOffset=V(-Math.sin(heading)*13,7.5,-Math.cos(heading)*15);
        camera.position=B.Vector3.Lerp(camera.position,V(playerPosition.x,ground,playerPosition.z).add(camOffset),1-Math.exp(-dt*1.8));
        camera.setTarget(V(playerPosition.x,ground+2,playerPosition.z+5));
      }
      updateWorldEnvironment(dt);
      updateAudio();
      if(toastTimer>0){toastTimer-=dt;if(toastTimer<=0)$('toast').classList.remove('show');}
      scene.render();
    });
    window.addEventListener('resize',()=>engine.resize(),{passive:true});
    window.addEventListener('visibilitychange',()=>{if(document.hidden&&state==='playing')pauseGame();});
  } catch(error) {
    showError(error);
  }
}
window.addEventListener('error',e=>{
  if($('errorScreen')&&!$('errorScreen').classList.contains('hidden'))return;
  if(e.error)console.error(e.error);
});
boot();
})();