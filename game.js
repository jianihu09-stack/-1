(() => {
'use strict';

const B = window.BABYLON;
const $ = (id) => document.getElementById(id);
const canvas = $('gameCanvas');
const START_Z = -1740;
const FINISH_Z = 1780;
const CHECKPOINT_Z = [-1160, -580, 0, 580, 1160, 1600];
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const V = (x, y, z) => new B.Vector3(x, y, z);
const C = (hex) => B.Color3.FromHexString(hex);
const MODES = {
  bike: { name: '山地车', max: 33, accel: 17, turn: 1.5, grip: 6.0, jump: 9.8 },
  snow: { name: '雪地滑行', max: 31, accel: 15, turn: 1.85, grip: 8.5, jump: 9.4 },
  glide: { name: '幻翼滑翔', max: 39, accel: 12, turn: 1.2, grip: 2.5, jump: 8.4 }
};
let engine, scene, camera, shadowGenerator;
let playerRoot, trickRoot, riderRoot, bikeGroup, snowGroup, glideGroup;
let wheelFront, wheelRear, playerMeshes = [];
let importedBikeGroup = null, importedBikeLoaded = false;
let mode = 'bike', selectedMode = 'bike', state = 'menu';
let elapsed = 0, score = 0, checkpointIndex = 0;
let heading = 0, speed = 0, jumpHeight = 0, verticalSpeed = 0, airtime = 0;
let activeTrick = null, trickComboWasDown = false, jumpWasDown = false;
let toastTimer = 0, lastFrame = 0, sceneTime = 0;
let stickPointer = null;
const input = { left:false, right:false, forward:false, reverse:false, jump:false, stick:0 };
const activePointers = new Map();
const playerPosition = { x:0, z:START_Z };
const materials = {};
const isMobile = matchMedia('(pointer:coarse)').matches || innerWidth < 760;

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
function tube(name, parent, points, radius, material, tessellation = 8) {
  const m = B.MeshBuilder.CreateTube(name,{path:points.map(p=>V(p[0],p[1],p[2])),radius,tessellation,cap:B.Mesh.CAP_ALL},scene);
  m.parent = parent;
  m.material = material;
  m.isPickable = false;
  return m;
}
function makeTerrain() {
  const segments = isMobile ? 128 : 160;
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
      colors.push(clamp(rgb[0],0,1),clamp(rgb[1],0,1),clamp(rgb[2],0,1),1);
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
  while(made<(isMobile?270:430) && tries<1800) {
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
  for(let i=0;i<(isMobile?100:180);i++){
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
  for(let i=0;i<9;i++){
    const z=-1450+i*360,x=routeX(z)+(i%2?25:-25),y=terrainHeight(x,z);
    const pad=B.MeshBuilder.CreateBox('Alpine launch ramp '+i,{width:25,height:1.4,depth:19},scene);
    pad.position=V(x,y+1.15,z+2);pad.rotation.x=.12;pad.material=ice;pad.isPickable=false;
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
  playerRoot=new B.TransformNode('Player vehicle root',scene);
  trickRoot=new B.TransformNode('Rider trick pivot',scene);
  trickRoot.parent=playerRoot;
  riderRoot=new B.TransformNode('Rider articulated model',scene);
  riderRoot.parent=trickRoot;
  const jacket=mat('Rider glacier jacket','#d4eee3',.5);
  const darkJacket=mat('Rider jacket shadow','#4e8178',.55);
  const pants=mat('Rider technical pants','#263943',.72);
  const helmet=mat('Rider helmet','#e9d7a8',.28,.05);
  const visor=mat('Helmet visor','#25343a',.18,.25);
  const rubber=mat('Protective rubber','#182327',.9);
  const metal=mat('Bike brushed alloy','#aabdc0',.28,.45);
  const orange=mat('Frame orange accent','#d98a4b',.48);
  const frameMat=mat('Bike frame pearl','#d6e9df',.4,.2);
  const tireMat=mat('Bike tire rubber','#11191d',.95);
  const rimMat=mat('Bike wheel rim','#c4d4d2',.28,.48);
  const boardMat=mat('Snowboard graphite','#243942',.3,.22);
  const boardTop=mat('Snowboard top','#d5e7e2',.5);
  const wingMat=mat('Wing suit fabric','#c39c65',.85);
  sphere('Rider torso',riderRoot,[0,1.72,-.03],[.72,.98,.53],jacket,24).rotation.x=-.24;
  sphere('Rider chest panel',riderRoot,[0,1.77,.245],[.47,.52,.12],darkJacket,16);
  sphere('Rider head',riderRoot,[0,2.57,.09],[.43,.46,.4],pants,20);
  sphere('Helmet shell',riderRoot,[0,2.68,.03],[.53,.38,.48],helmet,20);
  box('Helmet visor',riderRoot,[0,2.58,.42],[.39,.12,.06],visor);
  box('Helmet peak',riderRoot,[0,2.5,.43],[.48,.07,.23],helmet);
  box('Rider backpack',riderRoot,[0,1.78,-.39],[.43,.57,.24],rubber);
  box('Backpack flap',riderRoot,[0,2.05,-.4],[.35,.12,.25],orange);
  tube('Left upper arm',riderRoot,[[-.3,2.02,.02],[-.56,1.88,.25],[-.64,1.5,.55]],.13,jacket,10);
  tube('Right upper arm',riderRoot,[[.3,2.02,.02],[.56,1.88,.25],[.64,1.5,.55]],.13,jacket,10);
  sphere('Left glove',riderRoot,[-.64,1.47,.58],[.2,.16,.19],rubber);
  sphere('Right glove',riderRoot,[.64,1.47,.58],[.2,.16,.19],rubber);
  tube('Left thigh',riderRoot,[[-.2,1.12,-.1],[-.28,.78,.14],[-.25,.47,.24]],.18,pants,10);
  tube('Right thigh',riderRoot,[[.2,1.12,-.1],[.28,.78,.14],[.25,.47,.24]],.18,pants,10);
  tube('Left shin guard',riderRoot,[[-.25,.48,.24],[-.29,.27,.38],[-.3,.2,.55]],.13,darkJacket,10);
  tube('Right shin guard',riderRoot,[[.25,.48,.24],[.29,.27,.38],[.3,.2,.55]],.13,darkJacket,10);
  sphere('Left boot',riderRoot,[-.3,.18,.62],[.26,.16,.38],rubber);
  sphere('Right boot',riderRoot,[.3,.18,.62],[.26,.16,.38],rubber);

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

  snowGroup=new B.TransformNode('Snow equipment',scene);snowGroup.parent=trickRoot;
  box('Left freeride ski',snowGroup,[-.31,.08,.15],[.22,.12,2.8],boardMat,[0,0,-.025]);
  box('Right freeride ski',snowGroup,[.31,.08,.15],[.22,.12,2.8],boardMat,[0,0,.025]);
  box('Left ski top',snowGroup,[-.31,.15,.15],[.15,.025,2.55],boardTop);
  box('Right ski top',snowGroup,[.31,.15,.15],[.15,.025,2.55],boardTop);
  box('Snow binding left',snowGroup,[-.31,.23,.1],[.19,.13,.42],orange);
  box('Snow binding right',snowGroup,[.31,.23,.1],[.19,.13,.42],orange);

  glideGroup=new B.TransformNode('Wingsuit equipment',scene);glideGroup.parent=trickRoot;
  box('Left wingsuit membrane',glideGroup,[-.88,1.58,.04],[1.22,.055,.78],wingMat,[0,0,-.18]);
  box('Right wingsuit membrane',glideGroup,[.88,1.58,.04],[1.22,.055,.78],wingMat,[0,0,.18]);
  tube('Left wing leading edge',glideGroup,[[-.26,1.96,.1],[-1.47,1.64,.08]],.035,helmet);
  tube('Right wing leading edge',glideGroup,[[.26,1.96,.1],[1.47,1.64,.08]],.035,helmet);

  playerMeshes=[riderRoot,bikeGroup,snowGroup,glideGroup];
  [wheelFront,wheelRear,rimF,rimR].forEach(m=>{if(shadowGenerator)shadowGenerator.addShadowCaster(m);});
  setModeVisibility('bike');
}
function setModeVisibility(next) {
  mode=next;
  const showProceduralBike=next==='bike'&&!importedBikeLoaded;
  if(bikeGroup)bikeGroup.setEnabled(showProceduralBike);
  if(riderRoot)riderRoot.setEnabled(next!=='bike'||!importedBikeLoaded);
  if(snowGroup)snowGroup.setEnabled(next==='snow');
  if(glideGroup)glideGroup.setEnabled(next==='glide');
  if(importedBikeGroup)importedBikeGroup.setEnabled(next==='bike'&&importedBikeLoaded);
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
function buildScene() {
  scene=new B.Scene(engine);
  scene.clearColor=new B.Color4(.58,.76,.84,1);
  scene.fogMode=B.Scene.FOGMODE_EXP2;
  scene.fogDensity=.00023;
  scene.fogColor=C('#b8cbd0');
  scene.ambientColor=C('#667a7a');
  scene.imageProcessingConfiguration.toneMappingEnabled=true;
  scene.imageProcessingConfiguration.toneMappingType=B.ImageProcessingConfiguration.TONEMAPPING_ACES;
  scene.imageProcessingConfiguration.exposure=1.15;
  scene.imageProcessingConfiguration.contrast=1.12;

  const hemi=new B.HemisphericLight('Alpine ambient',V(0,1,0),scene);
  hemi.intensity=.78;
  hemi.diffuse=C('#dce9e8');hemi.groundColor=C('#59665d');
  const sun=new B.DirectionalLight('Alpine sun',V(-.48,-1,.34),scene);
  sun.position=V(380,650,-480);sun.intensity=2.05;sun.diffuse=C('#fff0d7');
  if(B.ShadowGenerator){
    shadowGenerator=new B.ShadowGenerator(isMobile?1024:1536,sun);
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
  makeTrail();
  makeForest();
  makeHutsAndRidges();
  makeCheckpoints();
  makeCharacter();
  if(shadowGenerator){
    for(const m of playerMeshes){
      if(m.getChildMeshes) m.getChildMeshes().forEach(x=>shadowGenerator.addShadowCaster(x));
    }
  }
  terrain.receiveShadows=true;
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
function updateHud() {
  $('timeValue').textContent=fmtTime(elapsed);
  $('speedValue').textContent=String(Math.round(Math.abs(speed)*3.6));
  $('scoreValue').textContent=Math.floor(score).toLocaleString('zh-CN');
  $('checkpointValue').textContent='检查点 '+checkpointIndex+' / 6';
  $('progressFill').style.width=clamp((playerPosition.z-START_Z)/(FINISH_Z-START_Z)*100,0,100)+'%';
}
function resetRun() {
  elapsed=0;score=0;checkpointIndex=0;heading=0;speed=0;jumpHeight=0;verticalSpeed=0;airtime=0;
  activeTrick=null;trickComboWasDown=false;jumpWasDown=false;
  playerPosition.x=routeX(START_Z);playerPosition.z=START_Z;
  trickRoot.rotation.set(0,0,0);
  playerRoot.position=V(playerPosition.x,terrainHeight(playerPosition.x,START_Z),START_Z);
  playerRoot.rotation.y=0;
  Object.keys(input).forEach(k=>{if(k!=='stick')input[k]=false;});
  activePointers.clear();input.stick=0;
  updateHud();
}
function startGame() {
  resetRun();
  setModeVisibility(selectedMode);
  state='playing';
  $('menuScreen').classList.add('hidden');
  $('pauseScreen').classList.add('hidden');
  $('finishScreen').classList.add('hidden');
  $('hud').classList.remove('hidden');
  setToast('出发 · 探索阿尔卑斯山谷');
}
function pauseGame() {
  if(state!=='playing')return;
  state='paused';$('pauseScreen').classList.remove('hidden');
}
function resumeGame() {
  if(state!=='paused')return;
  state='playing';$('pauseScreen').classList.add('hidden');
}
function returnToMenu() {
  state='menu';$('hud').classList.add('hidden');
  $('pauseScreen').classList.add('hidden');$('finishScreen').classList.add('hidden');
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
  const grounded=jumpHeight<=.015;
  const jumpPressed=input.jump&&!jumpWasDown;
  jumpWasDown=input.jump;
  const forward=input.forward&&!input.reverse;
  const reverse=input.reverse&&!input.forward;
  if(forward)speed+=cfg.accel*dt;
  else if(reverse)speed-=cfg.accel*.72*dt;
  else speed*=Math.exp(-.3*dt);
  speed=clamp(speed,-9,cfg.max);
  heading+=steer*cfg.turn*(.35+Math.min(Math.abs(speed)/24,.9))*dt;
  const fx=Math.sin(heading),fz=Math.cos(heading);
  playerPosition.x+=fx*speed*dt;
  playerPosition.z+=fz*speed*dt;
  playerPosition.x=clamp(playerPosition.x,-1980,1980);
  playerPosition.z=clamp(playerPosition.z,START_Z-50,FINISH_Z+20);
  if(Math.abs(playerPosition.x-routeX(playerPosition.z))>28)speed*=Math.exp(-.78*dt);

  if(grounded&&jumpPressed&&Math.abs(speed)>2){
    verticalSpeed=cfg.jump;jumpHeight=.02;airtime=0;score+=10;
    setToast('起跳 · 在空中重新组合按键施展特技');
  }
  if(jumpHeight>0||verticalSpeed>0){
    verticalSpeed-=(mode==='glide'?7.2:18)*dt;
    jumpHeight+=verticalSpeed*dt;
    airtime+=dt;
    if(mode==='glide'&&verticalSpeed< -3.4)verticalSpeed=-3.4;
    if(jumpHeight<=0){
      jumpHeight=0;verticalSpeed=0;
      const timeBonus=Math.round(Math.min(airtime,4)*55);
      const trickBonus=activeTrick&&activeTrick.complete?activeTrick.points:0;
      score+=80+timeBonus+trickBonus;
      setToast(trickBonus?'特技完成 · 落地奖励 +'+(80+timeBonus+trickBonus):'平稳着陆 · +'+(80+timeBonus)+' 分');
      airtime=0;activeTrick=null;trickRoot.rotation.set(0,0,0);
    }
  }
  const combo=input.jump&&(forward||reverse||Math.abs(steer)>.35);
  const comboPressed=combo&&!trickComboWasDown;
  trickComboWasDown=combo;
  if(!grounded&&jumpHeight>.35&&comboPressed&&!activeTrick){
    let kind,points,axis,direction=1;
    if(forward&&Math.abs(steer)>.35){kind='旋转空翻';points=360;axis='y';direction=Math.sign(steer);}
    else if(forward){kind='前空翻';points=260;axis='x';}
    else if(reverse){kind='后空翻';points=260;axis='x';direction=-1;}
    else{kind='侧身翻转';points=190;axis='z';direction=Math.sign(steer)||1;}
    activeTrick={kind,points,axis,direction,time:0,complete:false};
    setToast(kind+' · 保持空中动作');
  }
  if(activeTrick&&!activeTrick.complete){
    activeTrick.time+=dt;
    const p=clamp(activeTrick.time/.72,0,1);
    if(activeTrick.axis==='x')trickRoot.rotation.x=activeTrick.direction*p*TAU;
    else if(activeTrick.axis==='z')trickRoot.rotation.z=activeTrick.direction*p*TAU;
    else{trickRoot.rotation.x=p*TAU;trickRoot.rotation.y=activeTrick.direction*p*TAU;}
    if(p>=1){activeTrick.complete=true;setToast(activeTrick.kind+'完成 · 安全着陆可获得积分');}
  }
  while(checkpointIndex<CHECKPOINT_Z.length&&playerPosition.z>=CHECKPOINT_Z[checkpointIndex]){
    checkpointIndex++;score+=250;setToast('通过检查点 '+checkpointIndex+' / 6 · +250 分');
  }
  if(playerPosition.z>=FINISH_Z)completeRun();

  const ground=terrainHeight(playerPosition.x,playerPosition.z);
  playerRoot.position.x=playerPosition.x;
  playerRoot.position.y=ground+1.08+jumpHeight;
  playerRoot.position.z=playerPosition.z;
  playerRoot.rotation.y=heading;
  const bob=Math.sin(sceneTime*10)*Math.min(.035,Math.abs(speed)*.0012);
  riderRoot.position.y=bob;
  if(wheelFront&&mode==='bike'){
    const roll=speed*dt/0.575;
    wheelFront.rotate(B.Axis.X,roll,B.Space.LOCAL);
    wheelRear.rotate(B.Axis.X,roll,B.Space.LOCAL);
  }
  const camOffset=V(-Math.sin(heading)*13,7.5+jumpHeight*.28,-Math.cos(heading)*15);
  const desired=playerRoot.position.add(camOffset);
  camera.position=B.Vector3.Lerp(camera.position,desired,1-Math.exp(-dt*3.4));
  const look=playerRoot.position.add(V(Math.sin(heading)*3,1.8,Math.cos(heading)*5));
  camera.setTarget(look);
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
    if(['arrowup','arrowdown','arrowleft','arrowright',' '].includes(k))e.preventDefault();
    if(k==='a'||k==='arrowleft')input.left=true;
    if(k==='d'||k==='arrowright')input.right=true;
    if(k==='w'||k==='arrowup')input.forward=true;
    if(k==='s'||k==='arrowdown')input.reverse=true;
    if(k===' '||k==='spacebar')input.jump=true;
    if((k==='p'||k==='escape')&&!e.repeat){if(state==='playing')pauseGame();else if(state==='paused')resumeGame();}
    if(k==='1'||k==='2'||k==='3'){
      selectedMode=k==='1'?'bike':k==='2'?'snow':'glide';
      if(state==='playing')setModeVisibility(selectedMode);
    }
  },{passive:false});
  window.addEventListener('keyup',e=>{
    const k=e.key.toLowerCase();
    if(k==='a'||k==='arrowleft')input.left=false;
    if(k==='d'||k==='arrowright')input.right=false;
    if(k==='w'||k==='arrowup')input.forward=false;
    if(k==='s'||k==='arrowdown')input.reverse=false;
    if(k===' '||k==='spacebar')input.jump=false;
  });
  window.addEventListener('blur',()=>{
    Object.keys(input).forEach(k=>{if(k!=='stick')input[k]=false;});
    activePointers.clear();input.stick=0;stickPointer=null;
  });
  $('startButton').addEventListener('click',startGame);
  $('pauseButton').addEventListener('click',pauseGame);
  $('resumeButton').addEventListener('click',resumeGame);
  $('restartButton').addEventListener('click',startGame);
  $('againButton').addEventListener('click',startGame);
  $('menuButton').addEventListener('click',returnToMenu);
  $('finishMenuButton').addEventListener('click',returnToMenu);
  document.querySelectorAll('[data-select-mode]').forEach(b=>b.addEventListener('click',()=>{
    selectedMode=b.dataset.selectMode;
    document.querySelectorAll('[data-select-mode]').forEach(x=>x.classList.toggle('selected',x===b));
  }));
  document.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>{
    selectedMode=b.dataset.mode;
    setModeVisibility(selectedMode);
  }));
  bindHold($('forwardBtn'),'forward');
  bindHold($('reverseBtn'),'reverse');
  bindHold($('jumpBtn'),'jump');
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
    $('bootText').textContent='初始化 Babylon.js 3D 图形引擎…';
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
    $('bootText').textContent='加载高精度山地车手模型与贴图…';
    await loadMountainBikerAsset();
    setupControls();
    resetRun();
    $('bootText').textContent='完成角色模型、光照与碰撞路线…';
    state='menu';
    $('bootScreen').classList.add('hidden');
    $('menuScreen').classList.remove('hidden');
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
        camera.position=B.Vector3.Lerp(camera.position,V(playerPosition.x,ground+1.08,playerPosition.z).add(camOffset),1-Math.exp(-dt*1.8));
        camera.setTarget(V(playerPosition.x,ground+2,playerPosition.z+5));
      }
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