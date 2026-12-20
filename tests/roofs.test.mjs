// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {World,newWorld,points} from "../frontend/model.js"
import {capturePlan,designBuilding,placePlan} from "../frontend/buildings.js"
import {roofFootprint} from "../frontend/roof_footprint.js"
import {planRoof,applyRoof} from "../frontend/roofs.js"

const house=()=>new World(newWorld("Samples","KD_Roof",[3,7],[1,1],"blends_natural_01_32"))
const squares=(w=8,h=7,z=1)=>Array.from(points([10,10,w,h]),([x,y])=>({x,y,z}))
const material={id:"blue",tiles:{},pitches:["30","shallow","standard"],flat:"roofs_01_23"}
for(const dir of ["N","E","S","W","NS","WE","Quad","NE","SE","SW","NW"]){
  for(const prefix of ["Slope30","InnerSlope30","OuterSlope30","Peak30","ShallowSlope"])
    for(let i=1;i<=6;i++)material.tiles[prefix+dir+i]="roofs_01_"+Object.keys(material.tiles).length
}
const palette={materials:[material],flats:[],gables:[],fascias:[],plain:{E:"roofs_accents_01_22",S:"roofs_accents_01_45"}}
const plan=(world,cells,...args)=>planRoof(world,null,palette,cells,...args)
function place(w,p){
  assert.deepEqual(p.errors,[])
  w.begin("Generate roof");applyRoof(w,p);w.commit()
}
test("one reversible roof edit preserves the room, windows and other slots",()=>{
  const world=house()
  world.begin("House")
  placePlan(world,designBuilding(),10,10)
  world.set("1_Furniture",15,12,"chimney_01_1")
  world.commit()
  const cells=roofFootprint(world,null,{cursor:[12,13]})
  const original=structuredClone(world.doc)
  const pending=plan(world,cells)
  assert.match(pending.errors.join(),/Replace/)
  const ready=plan(world,cells,{replace:true})
  assert.deepEqual(world.doc,original)
  assert.equal(ready.removed,56)
  place(world,ready)
  assert.equal(world.tile("1_Furniture",15,12),"chimney_01_1")
  assert.deepEqual(world.doc.layers["0_Windows"],original.layers["0_Windows"])
  assert.deepEqual(world.doc.rooms,original.rooms)
  assert.deepEqual(plan(world,cells).changes,[])
  world.history()
  assert.deepEqual(world.doc.layers["1_Roof"],original.layers["1_Roof"])
  assert.equal(world.tile("0_RoofEaves",11,17),null)
  world.history(true)
  assert.equal(world.tile("0_RoofEaves",11,17),palette.plain.S)
  world.raw("1_Roof",11,17,"roofs_01_23")
  const copy=capturePlan(world,[10,10,8,7],"Roofed")
  assert.equal(copy.layers["0_RoofEaves"]["1,7"],palette.plain.S)
  assert.equal(copy.layers["1_Roof"]["1,7"],undefined)
  const other=house()
  other.begin("Copy");placePlan(other,copy,110,110);other.commit()
  assert.equal(other.tile("1_Roof",112,113),world.tile("1_Roof",12,13))
  assert.equal(other.tile("0_RoofEaves",111,117),palette.plain.S)
})

test("mixed heights, sections and local replacements have explicit priority",()=>{
  const world=house(),cells=squares()
  for(const c of cells)if(c.x>=15)c.z=2
  const section={base:1,box:[10,10,8,3],style:"flat"}
  const edit={x:10,y:10,z:1,layer:"Roof",id:"roofs_03_5"}
  const p=plan(world,cells,{style:"hip"},[section],[edit,{...edit,x:11,id:null}])
  assert.equal(p.surfaces.filter(s=>s.kind==="flat").length,15)
  place(world,p)
  assert.equal(world.tile("1_Roof",10,10),edit.id)
  assert.equal(world.tile("1_Roof",11,10),null)
  assert.equal(world.tile("1_Roof",12,10),material.flat)
  assert.equal(world.tile("1_Roof",15,10),null)
  assert.ok(world.tile("2_Roof",15,10))
  assert.equal(world.tile("1_Floor",15,10),null)
  assert.throws(()=>plan(world,cells,{},[],[{...edit,x:80}]),/within the roof/)
})

test("manual pieces on a taller wing cannot enter a room or stairwell on a lower level",()=>{
  const world=house(),cells=squares(6,4)
  for(const c of cells)if(c.x>=13)c.z=2
  world.doc.rooms.push({x:13,y:10,z:1,w:2,h:2,name:"bedroom"})
  world.raw("0_Stack01",14,12,"fixtures_stairs_01_41")
  const before=structuredClone(world.doc)
  const options={style:"hip",replace:true}
  assert.deepEqual(plan(world,cells,options).errors,[])
  for(const [layer,id] of [
    ["Roof","roofs_03_5"],["RoofGable","walls_exterior_roofs_30_02_15"],
    ["RoofTrim","roofs_accents_01_17"],["RoofEaves",palette.plain.E]
  ]){
    for(const [y,z] of [[11,1],[12,1],[12,0]]){
      const p=plan(world,cells,options,[],[{x:14,y,z,layer,id}])
      assert.match(p.errors.join(),/occupied room or stair/,layer+" at y="+y+", z="+z)
      world.begin("Unsafe override")
      assert.throws(()=>applyRoof(world,p),/occupied room or stair/)
      assert.equal(world.tx.tiles.size,0)
      world.cancel()
    }
  }
  assert.deepEqual(world.doc,before)
})

test("manual eaves can follow an overhang at wall height without entering the ground floor",()=>{
  const world=house(),cells=squares(4,4)
  world.doc.rooms.push({x:10,y:10,z:0,w:4,h:4,name:"kitchen"})
  const options={style:"hip",overhang:1}
  const edge={x:15,y:11,z:0,layer:"RoofEaves",id:"roofs_accents_01_23"}
  assert.equal(plan(world,cells,options).tiles.find(t=>t.x===15&&t.y===11&&t.layer==="RoofEaves")?.z,0)
  assert.match(plan(world,cells,options,[],[{...edge,x:11}]).errors.join(),/occupied room or stair/)
  assert.match(plan(world,cells,options,[],[edge],new Set(["0_RoofEaves"])).errors.join(),/unlock/)
  place(world,plan(world,cells,options,[],[edge]))
  assert.equal(world.tile("0_RoofEaves",15,11),edge.id)
  world.history()
  assert.equal(world.tile("0_RoofEaves",15,11),null)
  assert.equal(world.tile("1_Roof",14,11),null)
})

test("locks, height, room safety and stale revisions stop a partial write",()=>{
  const world=house()
  const saved=plan(world,squares())
  assert.match(plan(world,squares(),{},[],[],new Set(["Roof"])).errors.join(),/unlock Roof/)
  world.begin("Protected")
  assert.throws(()=>applyRoof(world,saved,new Set(["Floor"])),/available/)
  world.cancel()
  assert.deepEqual(world.doc.layers,{})
  world.begin("Other edit");world.set("0_Furniture",55,55,"object_0");world.commit()
  world.begin("Stale preview")
  assert.throws(()=>applyRoof(world,saved),/changed/)
  world.cancel()
  assert.match(plan(world,squares(17,16,7)).errors.join(),/exceeds/)
  assert.throws(()=>plan(world,squares(1,1,8)),/free level/)
  world.raw("1_Floor",11,11,"floors_interior_tilesandwood_01_45")
  world.doc.rooms.push({x:10,y:10,z:1,w:3,h:4,name:"kitchen"})
  assert.match(plan(world,squares(),{replace:true}).errors.join(),/occupied room/)
})

test("eaves and flat infill respect the footprint, stair opening and ceiling mode",()=>{
  const world=house()
  world.raw("0_Furniture",11,10,"fixtures_stairs_01_41")
  world.raw("1_Floor",10,10,"ceilings_01_0")
  const cells=squares(4,5)
  const p=plan(world,cells,{overhang:1,style:"flat"})
  assert.equal(p.surfaces.filter(t=>t.extension).length,22)
  place(world,p)
  assert.equal(world.tile("1_Floor",11,10),null)
  assert.equal(world.tile("1_Roof",11,10),null)
  assert.equal(world.tile("1_Floor",9,9),null)
  assert.equal(world.tile("1_Floor",10,10),"ceilings_01_0")
  assert.equal(world.tile("1_Roof",9,9),material.flat)
  const q=plan(world,cells,{style:"flat",border:true,replace:true,ceiling:"omit"})
  place(world,q)
  assert.equal(world.tile("1_Floor",10,10),null)
  assert.equal(world.tile("1_Roof",9,9),null)
  assert.ok(world.tile("1_Roof",10,10))
  const next=plan(world,cells,{style:"flat",ceiling:"preserve"})
  assert.equal(next.changes.length,0)
})

test("an imported stack keeps its unrelated artwork and obeys native slot locks",()=>{
  const world=house()
  world.doc.vanilla={patterns:[["Stack01","Stack02"]],order:{"1:12,12":0}}
  world.raw("1_Stack01",12,12,"roofs_03_23")
  world.raw("1_Stack02",12,12,"rooftop_furniture_01_3")
  const p=plan(world,squares(),{replace:true},[],[],new Set(["Stack01"]))
  assert.match(p.errors.join(),/Stack01/)
  place(world,plan(world,squares(),{replace:true}))
  assert.equal(world.tile("1_Stack01",12,12),null)
  assert.equal(world.tile("1_Stack02",12,12),"rooftop_furniture_01_3")
  world.history()
  assert.equal(world.tile("1_Stack01",12,12),"roofs_03_23")
})

test("an exact rectangle cannot plug a stairwell or tear down a higher roof",()=>{
  const world=house()
  world.raw("0_Furniture",10,10,"fixtures_stairs_01_41")
  world.raw("2_Roof",10,10,"roofs_30_01_5")
  world.doc.rooms.push({x:10,y:10,z:1,w:3,h:4,name:"bedroom"})
  const options={style:"flat",replace:true}
  assert.throws(()=>plan(world,squares(1,1),options),/stair opening/)
  const blocked=plan(world,squares(4,4),options)
  assert.match(blocked.errors.join(),/occupied room/)
  assert.ok(!blocked.changes.some(t=>t.z===2))
  const other=plan(world,[{x:9,y:10,z:1}],{...options,border:true})
  place(world,other)
  assert.equal(world.tile("2_Roof",10,10),"roofs_30_01_5")
  assert.equal(world.tile("1_Roof",10,10),null)
})

test("replacement is bounded to recognizable roof tiles, height and edge strip",()=>{
  const world=house(),cells=squares(1,1)
  world.raw("1_Roof",10,10,"furniture_tables_low_01_2")
  world.raw("5_Roof",10,10,"roofs_01_22")
  world.raw("1_RoofGable",12,10,"walls_exterior_roofs_30_02_35")
  const options={style:"flat",replace:true,border:true}
  assert.match(plan(world,cells,options).errors.join(),/Occupied Roof/)
  world.raw("1_Roof",10,10,"roofs_01_5")
  place(world,plan(world,cells,options))
  assert.equal(world.tile("5_Roof",10,10),"roofs_01_22")
  assert.equal(world.tile("1_RoofGable",12,10),"walls_exterior_roofs_30_02_35")
})

test("a confirmed overhang cleanup also removes its supported outer eaves",()=>{
  const world=house(),cells=squares(3,3)
  place(world,plan(world,cells,{style:"hip",overhang:1}))
  assert.ok(world.tile("0_RoofEaves",14,9))
  assert.match(plan(world,cells,{style:"flat",replace:true}).warnings.join(),/overhang cleanup/)
  place(world,plan(world,cells,{style:"flat",replace:true,border:true}))
  assert.equal(world.tile("0_RoofEaves",14,9),null)
  assert.equal(world.tile("1_Roof",13,9),null)
})

test("the gable wall, trim and returns cannot block the top of a stair",()=>{
  const world=house()
  for(let y=17;y<=19;y++)world.raw("0_Furniture",18,y,"fixtures_stairs_01_"+(59-y))
  const p=planRoof(world,null,{...palette,gables:[{id:"brick",tiles:{},west:"west",north:"north"}]},
    squares(16,16),{style:"shed",shed:"S"})
  assert.deepEqual(p.errors,[])
  assert.ok(!p.changes.some(t=>t.x===18&&t.y>=17&&t.y<=19))
})

test("a clipped taller roof may have only a gable at the intervening height",()=>{
  const world=house(),cells=squares(3,3)
  world.raw("1_Roof",10,10,"roofs_30_01_1")
  world.raw("2_RoofGable",10,10,"walls_exterior_roofs_30_02_15")
  world.raw("3_Roof",10,10,"roofs_01_14")
  const options={style:"flat",replace:true,border:true}
  place(world,plan(world,cells,options))
  assert.equal(world.tile("3_Roof",10,10),null)
  assert.deepEqual(plan(world,cells,options).changes,[])
})
