export const stops={
  market:{name:"Ferry Market",x:-20,z:7},
  depot:{name:"Freight depot",x:4.4,z:-6.7},
  promenade:{name:"Village promenade",x:6.2,z:12.15},
  tower:{name:"Signal tower",x:19,z:-7},
} as const;
export type Stop=keyof typeof stops;

const contracts={
  ice:{title:"Ice for the fish auction",from:"depot",to:"market",lead:"Fish is coming in faster than the ice boat. One crate buys the morning catch another hour.",outcome:"The fish auction runs through the afternoon."},
  shade:{title:"Canvas for the school crossing",from:"market",to:"promenade",lead:"The children wait for the ferry in full sun. The market has a spare awning.",outcome:"The ferry queue has shade for tomorrow's school run."},
  lamps:{title:"Lantern glass for the quay",from:"promenade",to:"depot",lead:"Cracked storm lamps mark the freight steps. The repair shop made replacement glass.",outcome:"The freight steps are lit for the late unloading crew."},
  flag:{title:"Signal flag for the outer ferry",from:"depot",to:"tower",lead:"The outer ferry is watching for a visual signal. A new flag is waiting at freight.",outcome:"The outer ferry can read the tower from across the lagoon."},
  filters:{title:"Filters for the market water stand",from:"promenade",to:"market",lead:"The refill stand is down to one filter. The repair shop has the only spare.",outcome:"Market stalls can refill water through the evening."},
  cord:{title:"A radio lead for the ferry stall",from:"tower",to:"promenade",lead:"The promenade stall's radio has gone quiet. The tower has a spare lead.",outcome:"The promenade hears tomorrow's ferry announcements again."},
} as const satisfies Record<string,{title:string;from:Stop;to:Stop;lead:string;outcome:string}>;
export type ContractId=keyof typeof contracts;
export {contracts};

type Result={tide:number;delivered:ContractId|null;deferred:ContractId;outcome:string};
export type Ledger={tide:number;seen:ContractId[];selected:ContractId|null;stage:"open"|"collect"|"carry"|"delivered";history:Result[]};
type LedgerAction={type:"hear"|"choose"|"collect"|"deliver";id:ContractId;stop:Stop}|{type:"close"|"release"};
export const freshLedger=():Ledger=>({tide:1,seen:[],selected:null,stage:"open",history:[]});
const pairs:readonly (readonly [ContractId,ContractId])[]=[["ice","shade"],["lamps","flag"],["filters","cord"]];

export function orders(ledger:Ledger):readonly [ContractId,ContractId]{
  const pair=pairs[(ledger.tide-1)%pairs.length];
  const deferred=ledger.history.at(-1)?.deferred;
  if(!deferred)return pair;
  const rotating=pair[Math.floor((ledger.tide-1)/pairs.length)%pair.length];
  return [deferred,rotating===deferred?(pair[0]===deferred?pair[1]:pair[0]):rotating];
}

export function updateLedger(ledger:Ledger,action:LedgerAction):Ledger|null{
  const offered=orders(ledger);
  if(action.type==="close"||action.type==="release"){
    const delivered=ledger.stage==="delivered"?ledger.selected:null;
    if(action.type==="close"&&!delivered||action.type==="release"&&delivered)return null;
    const deferred=offered.find(id=>id!==delivered)??offered[0];
    const outcome=delivered?contracts[delivered].outcome:"The launch left with village cargo space unused.";
    return {...freshLedger(),tide:ledger.tide+1,history:[...ledger.history,{tide:ledger.tide,delivered,deferred,outcome}].slice(-6)};
  }
  if(!("id" in action)||!offered.includes(action.id))return null;
  const {id,stop}=action;
  const contract=contracts[id];
  if(action.type==="hear"&&ledger.stage==="open"&&stop===contract.to&&!ledger.seen.includes(id)){
    return {...ledger,seen:[...ledger.seen,id]};
  }
  if(action.type==="choose"&&ledger.stage==="open"&&ledger.seen.includes(id)&&stop===contract.to){
    return {...ledger,selected:id,stage:"collect"};
  }
  if(id!==ledger.selected)return null;
  if(action.type==="collect"&&ledger.stage==="collect"&&stop===contract.from)return {...ledger,stage:"carry"};
  if(action.type==="deliver"&&ledger.stage==="carry"&&stop===contract.to)return {...ledger,stage:"delivered"};
  return null;
}

export function loadLedger(storage:Pick<Storage,"getItem">):Ledger{
  const validId=(id:unknown):id is ContractId=>typeof id==="string"&&Object.hasOwn(contracts,id);
  try{
    const input=JSON.parse(storage.getItem("city-unmoors-tide-ledger")??"null") as Ledger|null;
    if(input&&Number.isSafeInteger(input.tide)&&input.tide>0
      &&Array.isArray(input.seen)&&input.seen.length<=2&&input.seen.every(validId)
      &&Array.isArray(input.history)&&input.history.length<=6&&input.history.every(item=>item&&validId(item.deferred)
        &&(item.delivered===null||validId(item.delivered))&&Number.isSafeInteger(item.tide)&&typeof item.outcome==="string")
      &&(input.stage==="open"?input.selected===null:["collect","carry","delivered"].includes(input.stage)&&validId(input.selected))){
      return input;
    }
  }catch{/* A new ledger can be started if storage is unavailable. */}
  return freshLedger();
}
