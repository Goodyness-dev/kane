import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { createCourier } from "./village";

type AvatarKind="courier"|"resident";
type Pose=(phase:number,movement:number)=>void;

const models={
  courier:new URL("./assets/courier-rocketbox.glb",import.meta.url).href,
  resident:new URL("./assets/resident-rocketbox.glb",import.meta.url).href,
};
const loader=new GLTFLoader();
const cache=new Map<AvatarKind,Promise<THREE.Group>>();

function source(kind:AvatarKind){
  let result=cache.get(kind);
  if(!result){
    result=loader.loadAsync(models[kind]).then(asset=>asset.scene);
    cache.set(kind,result);
  }
  return result;
}

function aimArm(bone:THREE.Object3D,elbow:THREE.Object3D){
  const parent=bone.parent;
  if(!parent)return;
  const direction=elbow.getWorldPosition(new THREE.Vector3()).sub(bone.getWorldPosition(new THREE.Vector3())).normalize();
  const lower=new THREE.Vector3(Math.sign(direction.x)*.105,-1,.035).normalize();
  const correction=new THREE.Quaternion().setFromUnitVectors(direction,lower);
  const parentRotation=parent.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.premultiply(parentRotation.clone().invert().multiply(correction).multiply(parentRotation));
  bone.updateWorldMatrix(true,true);
}

function walkingPose(avatar:THREE.Group):Pose{
  const tracks:{bone:THREE.Object3D;rest:THREE.Quaternion;axis:THREE.Vector3;gain:number;cycle:number;flex:boolean}[]=[];
  for(const [side,cycle] of [["Left",0],["Right",Math.PI]] as const){
    const shoulder=avatar.getObjectByName(side+"Arm");
    const elbow=avatar.getObjectByName(side+"ForeArm");
    if(shoulder&&elbow)aimArm(shoulder,elbow);
    for(const [suffix,gain,flex] of [["UpLeg",.36,false],["Leg",.49,true],["Arm",-.26,false],["ForeArm",-.14,true]] as const){
      const bone=avatar.getObjectByName(side+suffix);
      if(!bone)continue;
      const axis=new THREE.Vector3(1,0,0).applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion()).invert());
      tracks.push({bone,rest:bone.quaternion.clone(),axis,gain,cycle,flex});
    }
  }
  const delta=new THREE.Quaternion();
  return (phase,movement)=>{
    for(const track of tracks){
      const step=Math.sin(phase+track.cycle);
      const flex=track.flex?Math.max(0,step):step;
      track.bone.quaternion.copy(track.rest).multiply(delta.setFromAxisAngle(track.axis,flex*movement*track.gain));
    }
  };
}

export function attachAvatar(container:THREE.Group,kind:AvatarKind,
  options:{height?:number;coat?:number;pack?:boolean;onReady?:()=>void}={}):Pose{
  const placeholder=new THREE.Group();
  container.add(placeholder);
  let pose=createCourier(placeholder,{coat:options.coat,pack:options.pack});

  void source(kind).then(sourceModel=>{
    const avatar=clone(sourceModel) as THREE.Group;
    const actor=new THREE.Group();
    actor.add(avatar);
    actor.updateMatrixWorld(true);
    const left=avatar.getObjectByName("LeftArm");
    const right=avatar.getObjectByName("RightArm");
    if(left&&right&&left.getWorldPosition(new THREE.Vector3()).x<right.getWorldPosition(new THREE.Vector3()).x){
      avatar.rotation.y+=Math.PI;
      actor.updateMatrixWorld(true);
    }
    pose=walkingPose(avatar);
    actor.updateMatrixWorld(true);
    const bounds=new THREE.Box3().setFromObject(avatar,true);
    const height=bounds.max.y-bounds.min.y;
    if(!Number.isFinite(height)||height<=.1)throw new Error("The avatar has no valid bounds.");
    const scale=(options.height??1.78)/height;
    const center=bounds.getCenter(new THREE.Vector3());
    avatar.position.x-=center.x;
    avatar.position.y-=bounds.min.y;
    avatar.position.z-=center.z;
    actor.scale.setScalar(scale);
    avatar.traverse(node=>{
      if(node instanceof THREE.Mesh){
        node.castShadow=true;
        node.receiveShadow=true;
        node.frustumCulled=false;
        for(const material of Array.isArray(node.material)?node.material:[node.material]){
          if(material instanceof THREE.MeshStandardMaterial){
            // The source exports omit the glTF metallic factor. Clothing and skin are dielectric.
            material.metalness=0;
          }
        }
      }
    });
    container.remove(placeholder);
    container.add(actor);
    if(options.pack){
      const bagMaterial=new THREE.MeshStandardMaterial({color:0xa76333,roughness:.91});
      const bag=new THREE.Mesh(new THREE.CapsuleGeometry(.144,.19,5,12),bagMaterial);
      bag.scale.z=.49;
      bag.position.set(.014,1.14,-.205);
      const pocket=new THREE.Mesh(new THREE.CapsuleGeometry(.091,.082,4,10),new THREE.MeshStandardMaterial({color:0x775437,roughness:.9}));
      pocket.scale.set(1.20,1,.31);
      pocket.position.set(.014,1.075,-.278);
      const band=new THREE.Mesh(new THREE.BoxGeometry(.202,.021,.007),new THREE.MeshStandardMaterial({color:0xd5bc86,roughness:.64}));
      band.position.set(.014,1.195,-.276);
      container.add(bag,pocket,band);
    }
    options.onReady?.();
  }).catch(error=>console.warn("The character mesh could not load.",error));
  return (phase,movement)=>pose(phase,movement);
}
