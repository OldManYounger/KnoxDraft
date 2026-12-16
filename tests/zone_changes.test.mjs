// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {World,newWorld} from "../frontend/model.js"
import {zoneHits,zoneParts,deleteZone} from "../frontend/zones.js"
import {fitsBasement,suggestStair,basementReview} from "../frontend/basement_editor.js"
import {recordBounds,resizeRecord,displayedReferences,parkingChange,checkedBox,changeHeat,zonePatch} from "../frontend/zone_changes.js"

function fixture(){
  const d=newWorld("Draft","ZM_Edit",[32,46],[1,1],"blends_natural_01_32")
  d.vanilla={roomVersion:1}
  return new World(d)
}
const parking={type:"ParkingStall",id:"zone-car",z:0,name:"",box:[149,26,5,3],removable:true,
  record:{x:8341,y:11802,z:0,width:5,height:3,name:"",type:"ParkingStall"}}
const car={kind:"parking",value:"W",box:[149,29,5,3],vehicle:{distribution:"police",faceDirection:true}}
const box=[8341,11805,5,3]
const basementAssets={
  layouts:[
    {stairDir:"N",stairx:0,stairy:0,width:5,height:5},
    {stairDir:"N",stairx:1,stairy:1,width:6,height:6},
    {stairDir:"W",stairx:0,stairy:3,width:5,height:5}
  ],
  access:{test:{stairDir:"N",stairx:0,stairy:1,width:2,height:5}}
}
const site={kind:"basement",box:[10,20,7,7],value:"N",stairX:1,stairY:1,access:"test"}
function apply(w,fields){
  w.begin("Change")
  for(const [k,v] of Object.entries(fields))w.assign(k,v)
  w.commit()
}
function find(w,rows,x,y){
  return zoneHits(w,0,x,y,{filter:"parking",reference:displayedReferences(rows,w.doc)})[0]
}

test("stair recommendations fit the selected direction and prefer matches with a landing",()=>{
  const {layouts}=basementAssets
  assert.deepEqual(suggestStair(layouts,5,5,"N"),[0,0])
  assert.deepEqual(suggestStair(layouts,5,5,"W"),[0,3])
  assert.deepEqual(suggestStair(layouts,7,7,"N"),[1,1])
  assert.deepEqual(suggestStair([layouts[0]],6,6,"N"),[1,1])
  assert.deepEqual(suggestStair([layouts[0],{...layouts[0],height:6}],6,6,"N"),[1,1])
  assert.deepEqual(suggestStair(layouts,Infinity,8,"W"),[0,0])
  assert.equal(fitsBasement(layouts[2],5,5,"N",0,3),false)
  assert.equal(fitsBasement(layouts[2],5,5,"W",0,3),true)
  assert.equal(fitsBasement(layouts[2],5,5,"W",1,3),false)
  assert.equal(fitsBasement(layouts[2],5,5,"W",0,2),false)
})

test("basement preview validates anchors, layout fit, access and conflicts",()=>{
  const w=fixture()
  const check=(updates,other=[])=>basementReview({...site,...updates},basementAssets,w,other)
  const review=check({},[{box:[17,20,1,1]}])
  assert.equal(review.count,2)
  assert.deepEqual(review.patch,[11,20,2,5])
  assert.deepEqual(review.flight,[11,21,1,3])
  assert.deepEqual(review.landing,[11,20])
  const saved=w.doc.spawn
  w.doc.spawn=[11,22,0]
  assert.throws(()=>check({}),/spawn/)
  w.doc.spawn=saved
  assert.throws(()=>check({stairX:-1}),/three stair/)
  assert.throws(()=>check({stairY:1.5}),/three stair/)
  assert.throws(()=>check({stairY:5}),/three stair/)
  assert.throws(()=>check({stairX:3}),/layout/)
  assert.throws(()=>check({box:[1,0,7,7],stairY:0}),/landing/)
  assert.throws(()=>check({value:"W",stairY:3}),/access style/)
  assert.throws(()=>check({access:"constructor"}),/access style/)
  assert.throws(()=>check({},[{box:[16,20,1,1]}]),/marker overlaps/)
  w.doc.rooms=[{x:10,y:19,w:3,h:2,z:0}]
  assert.equal(check({}).count,2)
  w.doc.rooms[0].z=-1
  assert.throws(()=>check({}),/floor −1/)
})

test("move and resize a procedural site, switch the stairs and undo the change",()=>{
  const w=fixture(),pick=(x,y)=>zoneHits(w,0,x,y,{filter:"basement"})[0]
  apply(w,zonePatch(w,null,{entry:site}))
  const moved={kind:"basement",box:[12,40,5,5],value:"W",stairX:0,stairY:3}
  assert.deepEqual(basementReview(moved,basementAssets,w,[]).flight,[12,43,3,1])
  apply(w,zonePatch(w,pick(10,20),{entry:moved}))
  assert.equal(pick(10,20),undefined)
  assert.equal(pick(12,40).row,moved)
  w.history()
  assert.equal(pick(10,20).row,site)
  assert.equal(pick(12,40),undefined)
})

test("Move a native stall, see the new bounds, delete and undo twice without losing identity",()=>{
  const w=fixture(),rows=[parking],hit=find(w,rows,150,27)
  const change=parkingChange(parking,car,box)
  apply(w,zonePatch(w,hit,change))
  assert.equal(find(w,rows,150,27),undefined)
  const moved=find(w,rows,150,30)
  assert.equal(moved.id,parking.id)
  assert.equal(moved.row.name,"police")
  assert.deepEqual(moved.row.properties,{Direction:"W",FaceDirection:true})
  assert.equal(parking.record.name,"")
  w.begin("Delete");deleteZone(w,moved);w.commit()
  assert.deepEqual(w.doc.editedZones,{})
  assert.deepEqual(w.doc.removedZones,[parking.id])
  w.history();assert.equal(find(w,rows,150,30).row.name,"police")
  w.history();assert.equal(find(w,rows,150,27).row.name,"")
})

test("A custom mix replaces a native stall in one transaction and restores it on undo",()=>{
  const w=fixture(),hit=find(w,[parking],150,27)
  const mix={...car,vehicle:{...car.vehicle,custom:{vehicles:[{id:"Base.Van",weight:1}]}}}
  apply(w,zonePatch(w,hit,parkingChange(parking,mix,box)))
  assert.equal(find(w,[parking],150,27),undefined)
  assert.deepEqual(w.doc.gameplay,[mix])
  assert.deepEqual(w.doc.removedZones,[parking.id])
  w.history();assert.equal(find(w,[parking],150,27).id,parking.id)
  assert.equal(w.doc.gameplay,undefined)
})

test("Reproject polygon points in world tiles and preserve closed rings",()=>{
  const row={type:"ZombiesType",geometry:"polygon",z:0,points:[8200,11800,8206,11800,8200,11803,8200,11800]}
  const next=resizeRecord(row,[8210,11810,13,7])
  assert.deepEqual(recordBounds(next),[8210,11810,13,7])
  assert.deepEqual(next.points,[8210,11810,8222,11810,8210,11816,8210,11810])
  const w=fixture()
  w.doc.editedZones={p:next}
  const [result]=displayedReferences([{id:"p",record:row,geometry:row.geometry}],w.doc)
  assert.deepEqual(result.box,[18,34,13,7])
  assert.deepEqual(result.points,[18,34,30,34,18,40,18,34])
})

test("A straight path preserves its width and zero-span axis",()=>{
  const r={geometry:"polyline",points:[8210,11810,8222,11810],lineWidth:4}
  const w=fixture()
  assert.throws(()=>resizeRecord(r,[8210,11810,10,3]),/vertices/)
  w.doc.editedZones={p:resizeRecord(r,[8210,11820,12,1])}
  assert.deepEqual(displayedReferences([{id:"p",record:r}],w.doc)[0].box,[16,42,16,5])
})

test("Move an L-shaped heat group without filling its hole or overwriting another intensity",()=>{
  const w=fixture()
  w.doc.heat={"0,0":4,"1,0":4,"0,1":4,"1,1":7,"4,5":3}
  const hit=zoneHits(w,0,1,1)[0],parts=zoneParts(w,hit)
  assert.throws(()=>changeHeat(w,hit,[32,32,8,8],6,parts),/overwrite/)
  assert.throws(()=>changeHeat(w,hit,[248,0,8,8],6,parts),/outside/)
  assert.throws(()=>changeHeat(w,hit,[17,16,8,8],6),/multiples/)
  const heat=changeHeat(w,hit,[32,32,8,8],6,parts,true)
  assert.deepEqual(heat,{"4,4":6,"5,4":6,"4,5":6,"1,1":7})
  assert.deepEqual(w.doc.heat,{"0,0":4,"1,0":4,"0,1":4,"1,1":7,"4,5":3})
})

test("Edit a legacy road into a styled navigation rectangle and reject stale or invalid selections",()=>{
  const w=fixture()
  w.doc.roads=[[0,0,8,8]]
  const hit=zoneHits(w,0,0,0)[0]
  assert.throws(()=>checkedBox(w,[8191,11776,1,1],0),/inside/)
  assert.throws(()=>checkedBox(w,[8192,11776,1,1],32),/inside/)
  const entry={kind:"road",value:"trail",box:checkedBox(w,[8201,11776,5,2],0)}
  apply(w,zonePatch(w,hit,{entry}))
  assert.deepEqual(w.doc.roads,[])
  assert.deepEqual(w.doc.gameplay,[entry])
  assert.throws(()=>zonePatch(w,hit,{entry}),/changed/)
  w.history();assert.deepEqual(w.doc.roads,[[0,0,8,8]])
})
