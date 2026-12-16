// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {newWorld,World} from "../frontend/model.js"
import {zoneHits,zoneLabels,zoneParts,deleteZone,referenceContains,lineOffset,basementStair} from "../frontend/zones.js"

function makeWorld(vanilla=false,size=[2,1]){
  const d=newWorld("Zone test","ZM_Zones",[35,35],size,"blends_natural_01_32")
  d.spawn=[8,8,0]
  d.layers={"0_Floor":{"8,8":"blends_street_01_80"},"0_Walls":{"8,8":"walls_exterior_house_01_17"}}
  d.gameplay=[]
  if(vanilla)d.vanilla={roomVersion:1,stats:{},patterns:[],order:{}}
  return new World(d)
}
const box=[8,8,8,8]
const room=(z=0)=>({name:"kitchen",x:8,y:8,w:10,h:10,z})
const ref=(n,extra={})=>({id:"zone-"+String(n).padStart(32,"0"),type:"TownZone",name:"Test",
  box:[...box],z:0,removable:true,reason:"",referenceOnly:false,...extra})
function remove(w,hit,whole=false){
  w.begin("Remove zone")
  try{
    const count=deleteZone(w,hit,whole)
    w.commit()
    return count
  }catch(e){w.cancel();throw e}
}

test("rooms win, then smaller features and reverse paint order, regardless of display switches",()=>{
  const w=makeWorld(true),d=w.doc
  d.rooms=[room(),{...room(),name:"office"}]
  d.parking=[[...box]]
  d.roads=[[...box]]
  d.heat={"1,1":255}
  d.gameplay=[
    {kind:"zone",value:"Forest",box:[...box]},
    {kind:"parking",value:"E",box:[...box]},
    {kind:"spawn",value:"unemployed",box:[8,8,1,1]},
    {kind:"street",value:"Maple Ave",box:[5,6,32,9]}
  ]
  const options={reference:[ref(1)],showHeat:false,showFeatures:false}
  const hits=zoneHits(w,0,8,8,options)
  assert.deepEqual(hits.map(h=>h.kind),["room","room","spawn","parking","zone","parking","road","heat","reference","street"])
  assert.equal(hits[0].row.name,"office")
  assert.ok(hits.every(h=>h.label.startsWith(zoneLabels[h.kind])))
  const parking=zoneHits(w,0,8,8,{...options,filter:"parking"})
  assert.deepEqual(parking.map(h=>[h.field,h.value]),[["gameplay","E"],["parking","N"]])
  assert.equal(zoneHits(w,0,15,15,{filter:"road"}).length,1)
  assert.deepEqual(zoneHits(w,0,16,15,{filter:"road"}),[])
  assert.deepEqual(zoneHits(w,0,15,16,{filter:"road"}),[])
})

test("legacy basement markers show the same west-facing flight the game generates",()=>{
  for(const d of ["E","S"]){
    const native=ref(1,{type:"Basement",properties:{StairDirection:d,StairX:2,StairY:4}})
    assert.deepEqual(basementStair(native),[10,12,3,1])
    assert.equal(native.properties.StairDirection,d)
    assert.equal(basementStair({kind:"basement",box,value:d,stairX:2,stairY:4}),null)
  }
})

test("a basement filter isolates authored and imported stairs without selecting a room or stall",()=>{
  const w=makeWorld(true)
  w.doc.removedZones=[]
  w.doc.rooms=[room()]
  const site={kind:"basement",box:[...box],value:"N",stairX:1,stairY:2,access:"ba_interior_north_06"}
  w.doc.gameplay=[site,{kind:"parking",box:[...box],value:"E"}]
  const native=ref(2,{type:"Basement",properties:{StairDirection:"W",StairX:3,StairY:0}})
  const opts={filter:"basement",reference:[native,ref(3,{type:"ParkingStall"})]}
  const pick=()=>zoneHits(w,0,10,10,opts)
  const [added,original]=pick()
  assert.deepEqual(pick().map(hit=>hit.field),["gameplay","reference"])
  assert.match(added.label,/Procedural basement · N stairs · 1, 2 · ba_interior_north_06/)
  assert.deepEqual(basementStair(added.row),[9,10,1,3])
  assert.deepEqual(basementStair(original.row),[11,8,3,1])
  assert.deepEqual(zoneHits(w,-1,10,10,opts),[])
  const before=structuredClone(w.doc)
  remove(w,added)
  assert.equal(pick().length,1)
  assert.equal(pick()[0].id,native.id)
  remove(w,pick()[0])
  assert.deepEqual(pick(),[])
  assert.deepEqual(w.doc.removedZones,[native.id])
  w.history();w.history()
  assert.deepEqual(w.doc,before)
})

test("only the active floor and in-project part of a reference are selectable",()=>{
  const w=makeWorld(true)
  w.doc.rooms=[room(-32),room(31)]
  w.doc.parking=[[...box]]
  w.doc.heat={"1,1":5}
  w.doc.gameplay=[{kind:"biome",value:"0",box:[...box]}]
  const reference=[ref(1,{z:-32,box:[-5,-6,20,21],removable:false,reason:"Boundary"})]
  assert.deepEqual(zoneHits(w,-32,-1,1,{reference}),[])
  assert.deepEqual(zoneHits(w,-32,8,8,{reference}).map(h=>h.kind),["room","reference"])
  assert.deepEqual(zoneHits(w,31,8,8,{reference}).map(h=>h.kind),["room"])
  assert.deepEqual(zoneHits(w,1,8,8,{reference}),[])
  const [biome]=zoneHits(w,0,8,8,{biomes:{0:"Water"},filter:"biome"})
  assert.equal(biome.value,"0")
  assert.match(biome.label,/Water/)
})

test("deleting one occurrence preserves duplicate features, painted tiles and the primary spawn",()=>{
  for(const [kind,value] of [["zone","Forest"],["parking","S"],["biome","0"],["street","Oak Lane"],
    ["map","service"],["spawn","unemployed"],["road","Nav"],["parking",null],["room","kitchen"]]){
    const w=makeWorld(),d=w.doc
    const field=kind==="road"?"roads":kind==="room"?"rooms":value===null?"parking":"gameplay"
    const item=field==="rooms"?room():field==="gameplay"?{kind,value,box:[8,8,1,1]}:[...box]
    d[field]=[item,structuredClone(item)]
    const before=structuredClone(d),[hit]=zoneHits(w,0,8,8,{filter:kind})
    assert.equal(hit.index,1)
    assert.equal(remove(w,hit,true),1)
    assert.equal(d[field].length,1)
    assert.equal(d[field][0],item)
    assert.deepEqual(d.spawn,before.spawn)
    assert.deepEqual(d.layers,before.layers)
    assert.equal(w.undoStack.length,1)
    w.history();assert.deepEqual(d,before)
    w.history(true);assert.equal(d[field].length,1)
  }
})

test("a whole imported room includes its other rectangles but keeps linked rooms and repairs groups",()=>{
  const w=makeWorld(true),source="v35_35_0"
  w.doc.rooms=[{...room(),source},{...room(),x:18,source},
    {...room(),x:28,group:source},{...room(),x:38,group:source}]
  const pick=()=>zoneHits(w,0,8,8)[0]
  const before=structuredClone(w.doc.rooms)
  assert.deepEqual(zoneParts(w,pick()),[[8,8,10,10],[18,8,10,10]])
  assert.equal(remove(w,pick()),1)
  assert.equal(w.doc.rooms[1].group,source)
  w.history()
  assert.equal(remove(w,pick(),true),2)
  assert.equal(w.doc.rooms.length,2)
  assert.match(w.doc.rooms[0].group,/^building-[a-f0-9]{32}$/)
  assert.equal(w.doc.rooms[0].group,w.doc.rooms[1].group)
  w.history();assert.deepEqual(w.doc.rooms,before)
})

test("legacy rooms and protected buildings cannot be removed",()=>{
  const w=makeWorld(true),source="v35_35_0"
  w.doc.rooms=[{...room(),source}]
  const protectedRooms=new Set()
  const [earlyPick]=zoneHits(w,0,8,8,{protectedRooms})
  protectedRooms.add(source)
  assert.throws(()=>remove(w,earlyPick),/cell boundary/)
  const [protectedRoom]=zoneHits(w,0,8,8,{protectedRooms})
  assert.equal(protectedRoom.locked,true)
  assert.throws(()=>remove(w,protectedRoom,true),/cell boundary/)
  delete w.doc.vanilla.roomVersion
  delete w.doc.rooms[0].source
  const [legacy]=zoneHits(w,0,8,8)
  assert.equal(legacy.locked,true)
  assert.throws(()=>remove(w,legacy),/older copy/)
  assert.equal(w.doc.rooms.length,1)
  assert.equal(w.undoStack.length,0)
})

test("heat defaults to one chunk and groups only four-connected chunks with exactly equal values",()=>{
  const w=makeWorld(),d=w.doc
  d.heat={"31,2":255,"32,2":255,"32,3":255,"31,3":254,"33,4":255,"32,4":0}
  const original={...d.heat},pick=()=>zoneHits(w,0,255,23)[0]
  assert.deepEqual(pick().box,[248,16,8,8])
  assert.deepEqual(zoneParts(w,pick()),[[248,16,8,8],[256,16,8,8],[256,24,8,8]])
  assert.equal(remove(w,pick()),1)
  assert.equal(d.heat["32,2"],255)
  w.history();assert.deepEqual(d.heat,original)
  assert.equal(remove(w,pick(),true),3)
  assert.deepEqual(d.heat,{"31,3":254,"33,4":255,"32,4":0})
  assert.equal(remove(w,zoneHits(w,0,256,32)[0],true),1)
  assert.deepEqual(zoneHits(w,0,256,32),[])
  w.history();w.history();assert.deepEqual(d.heat,original)
})

test("heat grouping never wraps rows and handles a fully painted 4 × 4 project",()=>{
  const w=makeWorld(false,[4,4])
  w.doc.heat={"127,0":1,"0,1":1}
  assert.equal(zoneParts(w,zoneHits(w,0,1023,0)[0]).length,1)
  for(let y=0;y<128;y++)for(let x=0;x<128;x++)w.doc.heat[x+","+y]=1
  assert.equal(remove(w,zoneHits(w,0,1023,1023)[0],true),16384)
  assert.deepEqual(w.doc.heat,{})
  w.history();assert.equal(Object.keys(w.doc.heat).length,16384)
})

test("reference removal records only the specific ID on a vanilla copy and supports undo",()=>{
  const reference=[ref(1),ref(2,{referenceOnly:true}),ref(3,{removable:false,reason:"Crosses border"})]
  const original=structuredClone(reference)
  const w=makeWorld(true),pick=()=>zoneHits(w,0,8,8,{filter:"reference",reference})
  const [locked,hit]=pick()
  assert.throws(()=>remove(w,locked),/Crosses border/)
  assert.equal(hit.referenceOnly,true)
  assert.equal(remove(w,hit),1)
  assert.deepEqual(w.doc.removedZones,[reference[1].id])
  assert.deepEqual(pick().map(h=>h.id),[reference[2].id,reference[0].id])
  assert.deepEqual(reference,original)
  w.history();assert.equal(pick().length,3)
  w.history(true);assert.equal(pick().length,2)
  const fresh=makeWorld()
  const [blocked]=zoneHits(fresh,0,8,8,{reference:[ref(1)]})
  assert.equal(blocked.locked,true)
  assert.throws(()=>remove(fresh,blocked),/vanilla copy/)
  assert.equal(fresh.doc.removedZones,undefined)
})

test("a stale, copied or wrong-project hit cannot remove a different occurrence",()=>{
  const w=makeWorld(),other=makeWorld()
  w.doc.parking=[[...box],[...box]]
  other.doc.parking=w.doc.parking
  const [hit]=zoneHits(w,0,9,9)
  assert.throws(()=>deleteZone(w,hit),/transaction/)
  assert.throws(()=>remove(other,hit),/stale/)
  assert.throws(()=>remove(w,{...hit,field:"spawn"}),/stale/)
  w.doc.parking[1][0]++
  assert.throws(()=>remove(w,hit),/stale/)
  w.doc.parking[1][0]--
  w.begin("Replace")
  w.assign("parking",[...w.doc.parking])
  assert.throws(()=>deleteZone(w,hit),/stale/)
  w.cancel()
  assert.equal(remove(w,hit),1)
  w.history()
  assert.deepEqual(zoneParts(w,hit),[])
  assert.throws(()=>remove(w,hit),/stale/)
  assert.equal(w.doc.parking.length,2)
})

test("polygon selection respects concave edges, implicit closure, winding and shared vertices",()=>{
  const w=makeWorld(true)
  const rows=[
    ref(1,{geometry:"polygon",box:[1,1,8,8],points:[1,1,8,1,8,3,3,3,3,8,1,8]}),
    ref(2,{geometry:"polygon",box:[1,1,8,8],points:[1,1,1,8,3,8,3,3,3,3,8,3,8,1,1,1]})
  ]
  const pick=(x,y)=>zoneHits(w,0,x,y,{reference:rows})
  assert.equal(pick(1,6).length,2)
  assert.equal(pick(6,1).length,2)
  assert.deepEqual(pick(5,5),[])
  assert.deepEqual(pick(8,1),[])
  const triangle=ref(3,{geometry:"polygon",box:[0,0,7,7],points:[0,0,6,6,0,6]})
  assert.ok(referenceContains(triangle,2,2),"Tile center on an edge")
  assert.ok(!referenceContains(triangle,3,2))
  assert.equal(lineOffset(triangle),0)
  assert.equal(remove(w,pick(1,6)[0]),1)
  assert.deepEqual(pick(1,6).map(h=>h.id),[rows[0].id])
})

test("thin polylines include crossed tile corners and endpoints without a closing segment",()=>{
  const w=makeWorld(true)
  for(const lineWidth of [undefined,0,1]){
    const row=ref(4,{geometry:"polyline",lineWidth,box:[2,2,7,11],points:[2,2,8,6,8,6,8,12]})
    const pick=(x,y)=>zoneHits(w,0,x,y,{reference:[row]})
    assert.equal(lineOffset(row),.5)
    assert.equal(pick(2,2).length,1)
    assert.equal(pick(8,12).length,1)
    assert.equal(pick(4,4).length,1,"Crosses a corner even though the center is over half a tile away")
    assert.deepEqual(pick(4,5),[])
    assert.deepEqual(pick(5,7),[],"Polyline stays open")
  }
})

test("wide lines include their width and round ends and honor negative project offsets and locks",()=>{
  const w=makeWorld(true)
  const row=ref(5,{geometry:"polyline",type:"Nav",lineWidth:6,box:[8,52,36,35],
    points:[11,55,22,55,32,60,35,63,40,73,40,83]})
  assert.equal(lineOffset(row),0)
  for(const p of [[14,52],[14,57],[8,54],[40,83],[42,80]])assert.ok(referenceContains(row,...p))
  for(const p of [[14,58],[8,52],[42,85],[43,80],[18,74]])assert.ok(!referenceContains(row,...p))
  const crossing=ref(6,{geometry:"polyline",lineWidth:3,box:[-4,5,16,3],points:[-3,6,10,6],
    z:-1,removable:false,reason:"Crosses boundary"})
  const pick=(x,y)=>zoneHits(w,-1,x,y,{reference:[crossing]})
  assert.equal(lineOffset(crossing),.5)
  for(const y of [5,6,7])assert.equal(pick(0,y).length,1)
  assert.deepEqual(pick(-1,6),[])
  assert.deepEqual(pick(0,8),[])
  assert.equal(pick(0,5)[0].locked,true)
  assert.throws(()=>remove(w,pick(0,5)[0]),/Crosses boundary/)
})
