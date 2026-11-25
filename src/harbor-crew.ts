import * as THREE from "three";
import type { World } from "./world.ts";
import { attachAvatar } from "./avatar";

function resident(name:string,coat:number,owner:THREE.Object3D,start:[number,number,number],direction:number,range=0){
  const root=new THREE.Group();
  root.name=name;
  root.position.set(...start);
  root.rotation.y=direction;
  const kind=coat===0x89936b||coat===0xb37c81||coat===0x8aa8b0?"resident":"courier";
  const height=kind==="resident"?1.65:1.72+Math.abs(Math.sin(start[0]))*.11;
  const pose=attachAvatar(root,kind,{coat,pack:range!==0,height});
  owner.add(root);
  return {root,pose,start,direction,range};
}

export function createHarborCrew(quay:THREE.Object3D,market:THREE.Object3D){
  const clerk=resident("depot clerk",0x89936b,quay,[6.4,.15,-7.6],.2);
  const courier=resident("freight courier",0x586e8a,quay,[2.5,.15,-5.8],.7,.6);
  const watchkeeper=resident("night watchkeeper",0xb88c51,quay,[2.4,.15,-8.3],.25);
  const crew=[
    clerk,courier,watchkeeper,
    resident("mooring worker",0x96a788,market,[-13.9,.15,3],-1.45),
    resident("fish vendor",0x8b7754,market,[-23.5,.15,2],.7),
    resident("produce vendor",0xb37c81,market,[-26.2,.15,-.2],2.8),
    resident("waterfront pedestrian",0xb8ae8b,quay,[-2.8,.15,11.8],1.57,2),
    resident("quay resident",0x8aa8b0,quay,[10.4,.15,12.1],-1.57,1.9),
  ];
  return {
    courier:courier.root,
    update(world:World,t:number,motion:boolean){
      clerk.root.visible=world.clerk==="on";
      watchkeeper.root.visible=world.clerk==="off";
      courier.root.visible=world.clerk==="on"||world.holder==="courier";
      for(const member of crew){
        if(!member.root.visible)continue;
        const pace=t*.39+member.start[0]*.8;
        const movement=motion&&member.range?Math.cos(pace):0;
        member.root.position.x=member.start[0]+(motion?Math.sin(pace)*member.range:0);
        member.root.rotation.y=member.direction+(member.range&&movement<0?Math.PI:0);
        member.pose(t*7+member.direction,Math.abs(movement)*.63);
      }
    },
  };
}
