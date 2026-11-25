import * as THREE from "three";

const paint = (color:number, roughness=.8, metalness=0) =>
  new THREE.MeshStandardMaterial({color,roughness,metalness});

function prism(parent:THREE.Object3D,size:[number,number,number],position:[number,number,number],material:THREE.Material,shadow=false){
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),material);
  mesh.position.set(...position);
  mesh.receiveShadow=true;
  mesh.castShadow=shadow;
  parent.add(mesh);
  return mesh;
}

export function tiledSurface(kind:"paving"|"concrete"|"wood"|"metal",x:number,y:number){
  const tile=document.createElement("canvas");
  tile.width=tile.height=256;
  const ctx=tile.getContext("2d")!;
  let seed=39727;
  const sample=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const base={paving:[161,155,136],concrete:[182,173,151],wood:[152,117,76],metal:[154,160,152]}[kind];
  const image=ctx.createImageData(256,256);
  for(let py=0;py<256;py++){
    for(let px=0;px<256;px++){
      const noise=(sample()-.5)*29+Math.sin(px*.037+py*.015)*5+Math.sin(py*.061)*4;
      const groove=kind==="wood"?(py%64<3?48:Math.sin(py*2.2+Math.sin(px*.03)*1.9)*8):
        kind==="metal"?(px%16<2?27:Math.sin(px*Math.PI/8)*12):
        kind==="paving"&&(py%64<2||(px+Math.floor(py/64)*64)%128<2)?26:0;
      const index=(py*256+px)*4;
      for(let channel=0;channel<3;channel++)image.data[index+channel]=base[channel]+noise-groove;
      image.data[index+3]=255;
    }
  }
  ctx.putImageData(image,0,0);
  ctx.fillStyle="rgba(68,83,65,.085)";
  for(let i=0;i<66;i++){
    ctx.beginPath(); ctx.ellipse(sample()*256,sample()*256,2+sample()*18,1+sample()*6,sample()*Math.PI,0,Math.PI*2);ctx.fill();
  }
  const map=new THREE.CanvasTexture(tile);
  map.colorSpace=THREE.SRGBColorSpace;map.wrapS=map.wrapT=THREE.RepeatWrapping;map.repeat.set(x,y);map.anisotropy=4;
  return map;
}

export function signboard(text:string,subtitle:string,width:number){
  const canvas=document.createElement("canvas");
  canvas.width=640;canvas.height=120;
  const ctx=canvas.getContext("2d")!;
  ctx.fillStyle="#233a35";ctx.fillRect(0,0,640,120);
  ctx.strokeStyle="#c7a45c";ctx.lineWidth=3;ctx.strokeRect(7,7,626,106);
  ctx.fillStyle="#f6e9c8";ctx.font="bold 47px Arial";ctx.textAlign="center";ctx.fillText(text,320,61,591);
  ctx.fillStyle="#d1b97f";ctx.font="18px Arial";ctx.fillText(subtitle,320,92,586);
  const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
  return new THREE.Mesh(new THREE.PlaneGeometry(width,width*120/640),new THREE.MeshBasicMaterial({map}));
}

export function createVillage(quay:THREE.Group,market:THREE.Group){
  const sand=paint(0xc9b996), foundation=paint(0x8d8573), plaster=[0xe5d3aa,0xddb192,0xa6b1a1,0xd7d9c3].map(color=>paint(color));
  const trim=paint(0xeee8d6), steel=paint(0x475651,.52,.30), red=paint(0x974e38,.7,.17), olive=paint(0x536d59,.7,.12);
  const glass=paint(0x6e9d9f,.29,.15), windowShade=paint(0x293d37), curb=paint(0xe3c49a), gold=paint(0xd3a553);
  red.map=tiledSurface("metal",2,1);olive.map=red.map;
  const plasterGrain=tiledSurface("concrete",2,2);
  for(const wall of plaster){wall.bumpMap=plasterGrain;wall.bumpScale=.035;}
  const house=(x:number,z:number,width:number,depth:number,facade:number,turn=0)=>{
    const group=new THREE.Group();group.position.set(x,0,z);group.rotation.y=turn;quay.add(group);
    const height=3.35;
    prism(group,[width+.22,.32,depth+.28],[0,.17,0],foundation);
    prism(group,[width,height,depth],[0,height/2+.22,0],plaster[facade%plaster.length],true);
    const slope=.34;
    for(const side of [-1,1]){
      const roof=prism(group,[width+.62,.12,depth*.566],[0,height+.65,side*depth*.237],facade%2?olive:red,true);
      roof.rotation.x=side*slope;
    }
    prism(group,[width+.62,.13,.18],[0,height+.65+depth*.1,0],trim);
    const face=depth/2+.045;
    prism(group,[width+.28,.18,.45],[0,.35,face],curb);
    prism(group,[.94,2.12,.08],[0,1.42,face],steel);
    prism(group,[.13,.08,.04],[.31,1.42,face+.07],gold);
    for(const side of [-1,1]){
      const offset=side*width*.268;
      prism(group,[1.35,1.19,.10],[offset,1.98,face],trim);
      prism(group,[1.18,1.03,.13],[offset,1.98,face+.04],windowShade);
      prism(group,[1.04,.90,.14],[offset,2.02,face+.08],glass);
      prism(group,[.048,.89,.16],[offset,2.02,face+.1],trim);
      prism(group,[1.11,.047,.16],[offset,2.02,face+.1],trim);
      prism(group,[1.49,.09,.22],[offset,1.43,face+.13],trim);
    }
    if(facade<3){
      prism(group,[width*.88,.12,1.05],[0,2.86,face+.4],facade%2?olive:red);
      for(const offset of [-width*.37,width*.37])prism(group,[.09,2.68,.09],[offset,1.53,face+.85],steel);
    }
  };

  prism(quay,[52,.8,12],[1,-.68,16],sand,true);
  prism(quay,[48,.20,2.8],[1,.04,11.4],curb);
  for(const [x,z,w,d,facade,turn] of [
    [-9,15.4,5.8,4.8,0,Math.PI],[-2.2,16.6,6.2,5.0,1,Math.PI],
    [4.9,15.1,6,4.3,2,Math.PI],[12,16.5,5.5,4.85,3,Math.PI],
    [18.4,16.7,6.4,4.9,0,Math.PI],[25,14.7,5.8,4.4,2,Math.PI],
    [-20,20,5.4,4.1,2,Math.PI],[-16,25,6,4.9,0,Math.PI],
    [3,25,6.3,4.8,1,Math.PI],[11,25,5.4,4.2,3,Math.PI],
  ])house(x,z,w,d,facade,turn);
  prism(quay,[52,.9,11],[1,-.77,24.3],sand);
  const storefront=signboard("QUAY PROVISIONS","GROCERIES  /  WATER  /  ICE",3.3);
  storefront.position.set(-2.2,2.75,14.02);storefront.rotation.y=Math.PI;quay.add(storefront);
  const marketSign=signboard("FERRY MARKET","FRESH FISH  /  PRODUCE",4.1);
  marketSign.position.set(-20,3.02,9.72);market.add(marketSign);
  const dockSign=signboard("BONDED FREIGHT","PARCELS AND RETURNS",4.2);
  dockSign.position.set(6,4.46,-.78);quay.add(dockSign);

  const rubber=paint(0x373a34), trunkMat=paint(0x80745a), leaf=[0x385837,0x4c723e,0x638649].map(color=>paint(color,.86));
  for(const [x,z,height] of [[-13,13,7],[-6,20.5,8.7],[2,12.7,6.7],[15,13.7,8],[23,11.8,6.8],[-14,23,6.6],[27,18,8.7]]){
    const tree=new THREE.Group();tree.position.set(x,.02,z);quay.add(tree);
    const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.13,.24,height,9),trunkMat);
    trunk.position.set(height*.04,height*.5,0);trunk.rotation.z=-.072;trunk.castShadow=true;tree.add(trunk);
    const palm=new THREE.Group();palm.position.set(height*.078,height,0);tree.add(palm);
    for(let branch=0;branch<9;branch++){
      const a=branch*2.39996,len=2+((branch*31)%7)*.17;
      const positions:number[]=[];
      for(let step=0;step<12;step++){
        const u=step/12,v=(step+1)/12;
        const point=(t:number,wing:number)=>{
          const span=Math.sin(t*Math.PI)*.46*wing;
          return [Math.cos(a)*t*len-Math.sin(a)*span,Math.sin(t*2.6)*.47-t*t*.88,Math.sin(a)*t*len+Math.cos(a)*span];
        };
        positions.push(...point(u,0),...point(v,-1),...point(v,0),...point(u,0),...point(v,0),...point(v,1));
      }
      const geo=new THREE.BufferGeometry();geo.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));geo.computeVertexNormals();
      const material=leaf[branch%3];material.side=THREE.DoubleSide;
      palm.add(new THREE.Mesh(geo,material));
    }
  }

  for(let i=0;i<14;i++){
    const x=-12+i*1.9;
    if(x<-5.8){
      prism(quay,[.16,.77,.16],[x,.58,10.72],steel);
      prism(quay,[1.6,.035,.045],[x+.82,.73,10.72],steel);
    }
    prism(quay,[.26,1.45,.33],[x,-.62,-7.1],rubber);
  }
  for(const x of [-9,-1,7,14,24]){
    prism(quay,[.11,4.3,.11],[x,2.18,12.1],steel);
    prism(quay,[.86,.09,.11],[x+.32,4.25,12.1],steel);
    prism(quay,[.36,.09,.21],[x+.65,4.18,12.1],trim);
  }
  const timber=paint(0xb48857,.94);
  timber.map=tiledSurface("wood",1,1);
  for(const [x,z] of [[-11.7,-5.9],[-10.7,-5.9],[13.7,8.36],[13.7,9.21]]){
    prism(quay,[.78,.57,.69],[x,.44,z],timber,true);
    for(const offset of [-.26,.26])prism(quay,[.044,.52,.72],[x+offset,.45,z],steel);
  }
  for(const [x,z] of [[-9.2,-6.55],[-4.3,-6.55],[-.5,-6.55],[13.8,6.2]]){
    const bollard=new THREE.Mesh(new THREE.CylinderGeometry(.12,.18,.55,10),steel);
    bollard.position.set(x,.43,z);bollard.castShadow=true;quay.add(bollard);
    prism(quay,[.43,.073,.17],[x,.7,z],gold);
  }
  for(const [x,z,angle] of [[-18,-24,.14],[9,-21,.32],[31,2,1.13],[-18,29,-.48]]){
    const boat=new THREE.Group();boat.position.set(x,-.72,z);boat.rotation.y=angle;quay.add(boat);
    const hull=new THREE.Mesh(new THREE.CapsuleGeometry(.54,3.7,5,10),red);
    hull.rotation.z=Math.PI/2;hull.scale.z=1.55;boat.add(hull);
    prism(boat,[3.5,.15,1.34],[0,.41,0],trim);
    prism(boat,[1.16,.77,1.07],[-.44,.84,0],plaster[0]);
    prism(boat,[1.42,.10,1.29],[-.44,1.27,0],olive);
    prism(boat,[.04,.46,.83],[.15,.97,0],glass);
  }
}

const personPart=new THREE.SphereGeometry(1,14,10);
let clothingMap:THREE.Texture|undefined;

export function createCourier(root:THREE.Group,style:{coat?:number; trousers?:number; skin?:number; pack?:boolean}={}){
  const jacket=paint(style.coat??0xbe8248,.94), stitching=paint(0x815739), undershirt=paint(0x546153,.96);
  const denim=paint(style.trousers??0x2f414c,.92), boot=paint(0x363431,.78), sole=paint(0x262b29,.84);
  const skin=paint(style.skin??0x774b36,.7), hair=paint(0x332c26,.87), bag=paint(0x435847,.95), strap=paint(0x303b34);
  const detail=paint(0xad985c,.55,.3);
  clothingMap??=tiledSurface("concrete",.6,.6);
  jacket.map=clothingMap;denim.map=clothingMap;
  const part=(parent:THREE.Group,center:[number,number,number],size:[number,number,number],material:THREE.Material)=>{
    const mesh=new THREE.Mesh(personPart,material);
    mesh.position.set(...center);mesh.scale.set(...size);mesh.castShadow=true;parent.add(mesh);return mesh;
  };
  part(root,[0,1.24,0],[.254,.342,.136],jacket);
  part(root,[0,.982,0],[.192,.162,.124],denim);
  part(root,[0,1.48,.005],[.135,.108,.108],stitching);
  part(root,[0,1.52,.019],[.082,.11,.071],skin);
  part(root,[0,1.675,.018],[.105,.133,.108],skin);
  part(root,[0,1.744,0],[.111,.073,.11],hair);
  part(root,[0,1.738,.115],[.104,.021,.082],undershirt);
  part(root,[0,1.65,.118],[.022,.027,.029],skin);
  for(const sign of [-1,1])part(root,[sign*.099,1.66,.014],[.025,.038,.025],skin);
  const belt=prism(root,[.37,.043,.25],[0,.988,0],sole);
  belt.castShadow=true;
  if(style.pack!==false){
    const messenger=part(root,[.023,1.17,-.157],[.181,.238,.099],bag);
    messenger.rotation.z=.08;
    for(const sign of [-1,1]){
      const webbing=prism(root,[.038,.43,.022],[sign*.134,1.22,-.124],strap);
      webbing.rotation.z=sign*.10;
    }
    prism(root,[.215,.026,.012],[.022,1.19,-.255],detail);
  }
  const legs:THREE.Group[]=[], arms:THREE.Group[]=[];
  for(const sign of [-1,1]){
    const leg=new THREE.Group();leg.position.set(sign*.102,.99,0);root.add(leg);legs.push(leg);
    part(leg,[0,-.208,0],[.105,.255,.09],denim);
    part(leg,[0,-.58,-.015],[.075,.23,.076],denim);
    part(leg,[0,-.862,.055],[.086,.081,.154],boot);
    part(leg,[0,-.918,.056],[.087,.039,.158],sole);
    const arm=new THREE.Group();arm.position.set(sign*.237,1.43,0);root.add(arm);arms.push(arm);
    arm.rotation.z=sign*.115;
    part(arm,[0,-.137,0],[.078,.198,.079],jacket);
    part(arm,[0,-.372,.015],[.059,.155,.06],jacket);
    part(arm,[0,-.492,.027],[.061,.036,.06],stitching);
    part(arm,[0,-.565,.036],[.052,.075,.043],skin);
  }
  return (phase:number,movement:number)=>{
    const swing=Math.sin(phase)*movement;
    legs[0].rotation.x=swing*.59;legs[1].rotation.x=-swing*.59;
    arms[0].rotation.x=-swing*.43-.045;arms[1].rotation.x=swing*.43-.045;
  };
}
