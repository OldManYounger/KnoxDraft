// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {newWorld,World,key} from "../frontend/model.js"
import {createForestStroke} from "../frontend/forest.js"
import {capturePlan,placePlan,checkPlan} from "../frontend/buildings.js"
import {forestBiomes,proceduralMarker} from "../frontend/foliage.js"

const base="blends_natural_01_32",pine="e_virginiapine_1_3",maple="e_redmaple_1_3"
const bush="vegetation_foliage_01_2",flower="d_plants_1_26",grass="blends_grassoverlays_01_0"
const groups=[
  {id:"treeMix",layer:"Vegetation",tiles:[{id:pine},{id:maple}]},
  {id:"shrubs",layer:"Vegetation",tiles:[{id:bush}]},
  {id:"wildflowers",layer:"Vegetation",tiles:[{id:flower}]},
  {id:"grass",layer:"FloorOverlay",tiles:[{id:grass}]}
]
const catalog={
  e_virginiapine_1:{props:{3:{tree:"4"}}},
  e_redmaple_1:{props:{1:{tree:"2"},3:{tree:"4"}}},
  vegetation_foliage_01:{props:{9:{container:"fruitbushd"}}},
  e_customJUMBO_1:{owner:"custom",props:{3:{tree:"4"}}},
  pond:{props:{4:{water:""}}},
  shore:{props:{1:{FloorMaterial:"Water"}}},
  forest_soil:{props:{0:{natureFloor:""}}},
  tree_pack:{props:{6:{tree:"3"}}}
}
function fresh(width=1){
  return new World(newWorld("Forest","ZMForest",[43,32],[width,1],base))
}
function brush(w,settings={},options={}){
  return createForestStroke(w,catalog,groups,{
    size:7,shape:"square",density:100,spacing:0,clustering:0,feather:0,seed:54,
    weights:{grass:100},...settings
  },options)
}
function apply(world,brush,method,...args){
  world.begin("Forest")
  brush[method](...args)
  world.commit()
  return brush.stats
}

const generated={generation:"procedural",biome:230,weights:{},jumbo:25}
test("Procedural markers use independent size and location streams and the same hover and stamp",()=>{
  const w=fresh(2)
  const options={...generated,density:67,size:35,spacing:1,clustering:42,feather:10}
  const engine=brush(w,options)
  const prediction=engine.preview(255,60)
  assert.ok(prediction.length>60)
  assert.equal(w.doc.proceduralTrees,undefined)
  const ids=new Set()
  const positions=new Set()
  for(const {id,x,y,layer,biome} of prediction){
    assert.equal(layer,"Vegetation")
    assert.equal(biome,230)
    assert.ok(proceduralMarker(id))
    ids.add(id)
    for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++)assert.ok(!positions.has(key(x+i,y+j)))
    positions.add(key(x,y))
  }
  assert.equal(ids.size,5)
  for(const jumbo of [0,100]){
    const other=brush(w,{...options,jumbo}).preview(255,60)
    assert.deepEqual(other.map(t=>key(t.x,t.y)),[...positions])
    assert.ok(other.every(t=>t.id.startsWith(jumbo?"jumbo":"vegetation")))
  }
  assert.equal(apply(w,engine,"stamp",255,60).changed,prediction.length)
  for(const {id,x,y} of prediction){
    assert.equal(w.tile("0_Vegetation",x,y),id)
    assert.equal(w.doc.proceduralTrees[key(x,y)],230)
  }
  const snapshot=structuredClone(w.doc)
  w.history()
  assert.ok(!w.doc.proceduralTrees)
  w.history(true)
  assert.deepEqual(w.doc,snapshot)
  const loaded=new World(structuredClone(snapshot))
  loaded.begin("Cancel")
  brush(loaded,{...generated,mode:"erase"}).fill([200,0,120,120])
  assert.equal(loaded.doc.proceduralTrees,undefined)
  loaded.cancel()
  assert.deepEqual(loaded.doc,snapshot)
})

test("An identical native marker can be assigned a new biome with a single history step",()=>{
  const w=fresh(),layer="0_Vegetation",tile="jumbo_tree_01_0"
  w.raw(layer,1,1,tile)
  const replace={...generated,mode:"replace",size:1,jumbo:100}
  assert.equal(apply(w,brush(w,generated),"stamp",1,1).changed,24)
  w.history()
  for(const biome of Object.keys(forestBiomes).map(Number)){
    assert.equal(apply(w,brush(w,{...replace,biome}),"stamp",1,1).changed,1)
    assert.equal(w.tile(layer,1,1),tile)
    assert.equal(w.treeBiome(layer,1,1),biome)
    assert.equal(apply(w,brush(w,{...replace,biome}),"stamp",1,1).changed,0)
  }
  assert.throws(()=>brush(w,{...replace,biome:64}),/biome/)
  w.history()
  assert.equal(w.treeBiome(layer,1,1),243)
  apply(w,brush(w,{mode:"replace",size:1,weights:{treeMix:100}}),"stamp",1,1)
  assert.equal(w.doc.proceduralTrees,undefined)
  w.history()
  assert.equal(w.treeBiome(layer,1,1),243)
  w.begin("Erase")
  w.paint(layer,[1,1,1,1],null)
  w.commit()
  assert.equal(w.doc.proceduralTrees,undefined)
  w.history()
  assert.equal(w.treeBiome(layer,1,1),243)
})

test("Procedural placement skips incompatible terrain, structures, roads, starts and locked layers",()=>{
  const w=fresh()
  const floors=["blends_street_01_80","forest_soil_0","pond_4","shore_1","blends_natural_02_5",
    ...[0,5,6,7,64,69,70,71].map(n=>"blends_natural_01_"+n)]
  floors.forEach((floor,x)=>w.raw("0_Floor",x,0,floor))
  w.raw("0_Furniture",13,0,"chair_0")
  w.doc.rooms=[{x:14,y:0,w:1,h:1,z:0}]
  w.doc.roads=[[15,0,1,1]]
  w.doc.spawn=[16,0,0]
  const settings={...generated,naturalOnly:false,mode:"replace"}
  for(const field of ["locked","hidden"]){
    assert.equal(apply(w,brush(w,settings,{[field]:new Set(["Vegetation"])}),"fill",[0,0,18,1]).changed,0)
  }
  assert.equal(apply(w,brush(w,settings),"fill",[0,0,18,1]).changed,1)
  assert.deepEqual(w.doc.proceduralTrees,{"17,0":230})
})

test("Marker-only eraser keeps imported markers, fixed trees and ground detail on the same square",()=>{
  const w=fresh(),layer="0_Vegetation"
  w.raw(layer,0,0,"jumbo_tree_01_0")
  w.raw(layer,1,0,pine)
  apply(w,brush(w,generated),"fill",[0,0,4,1])
  w.raw("0_FloorOverlay",2,0,grass)
  w.raw("0_Stack01",2,0,"vegetation_trees_01_10")
  const before=structuredClone(w.doc)
  assert.equal(apply(w,brush(w,{...generated,mode:"erase"}),"fill",[0,0,4,1]).changed,2)
  assert.deepEqual(w.doc.layers[layer],{"0,0":"jumbo_tree_01_0","1,0":pine})
  assert.equal(w.tile("0_FloorOverlay",2,0),grass)
  assert.equal(w.tile("0_Stack01",2,0),"vegetation_trees_01_10")
  w.history()
  assert.deepEqual(w.doc,before)
})

test("Portable prefabs retain the biome attached to each ground marker",()=>{
  const w=fresh()
  apply(w,brush(w,generated),"fill",[3,3,6,5])
  const p=JSON.parse(JSON.stringify(capturePlan(w,[3,3,6,5],"Garden")))
  assert.equal(Object.keys(p.proceduralTrees).length,30)
  w.begin("Garden")
  placePlan(w,p,20,30)
  w.commit()
  assert.equal(w.proceduralCount,60)
  assert.equal(w.treeBiome("0_Vegetation",25,34),230)
  w.history()
  assert.equal(w.proceduralCount,30)
  p.proceduralTrees["1,1"]=64
  assert.throws(()=>checkPlan(p),/procedural tree/)
})

test("Grass only writes floor details, clips borders, and respects empty groups and exclusions",()=>{
  const w=fresh()
  const s=apply(w,brush(w),"stamp",0,0)
  assert.deepEqual(s,{changed:16,skipped:0,counts:{grass:16}})
  assert.deepEqual(Object.keys(w.doc.layers),["0_FloorOverlay"])
  assert.equal(w.tile("0_Floor",0,0),base)
  for(const settings of [{density:0},{weights:{}},{weights:{grass:0}},{excluded:[grass]}]){
    assert.equal(apply(w,brush(w,settings),"stamp",30,30).changed,0)
  }
  const trees=brush(w,{weights:{treeMix:50,shrubs:0},excluded:[pine]})
  apply(w,trees,"stamp",11,11)
  assert.deepEqual(new Set(Object.values(w.doc.layers["0_Vegetation"])),new Set([maple]))
  assert.equal(w.undoStack.length,2)
})

test("Footprints are centered in tile space, with square, circular, feathered and even widths",()=>{
  const w=fresh()
  assert.equal(brush(w,{size:1,shape:"circle",feather:100}).preview(0,0).length,1)
  assert.equal(brush(w,{size:5,shape:"circle"}).preview(12,12).length,21)
  const square=brush(w,{size:8}).preview(12,12)
  assert.equal(square.length,64)
  assert.ok(square.every(({x,y})=>x>=8&&x<16&&y>=8&&y<16))
  assert.equal(brush(w,{size:101}).preview(70,70).length,10201)
  const soft=brush(w,{size:51,feather:75}).preview(56,56)
  assert.ok(soft.length<51*51/2&&soft.length>300)
  assert.ok(soft.some(p=>p.x===56&&p.y===56))
})

test("Preview matches a full stamp, respects limits, and never mutates tiles, history or statistics",()=>{
  const w=fresh()
  const b=brush(w,{size:41,weights:{treeMix:75,grass:15,shrubs:10},spacing:2,
    density:74,clustering:61,feather:23})
  const prediction=b.preview(60,60)
  assert.deepEqual(b.preview(60,60,17),prediction.slice(0,17))
  assert.deepEqual(b.preview(60,60,0),[])
  assert.deepEqual(w.doc.layers,{})
  assert.deepEqual(b.stats,{changed:0,skipped:0,counts:{}})
  assert.equal(w.tx,undefined)
  assert.equal(apply(w,b,"stamp",60,60).changed,prediction.length)
  for(const {x,y,id,layer} of prediction)assert.equal(w.tile("0_"+layer,x,y),id)
  const saved=structuredClone(w.doc.layers)
  w.history();assert.equal(w.visible(0,0,200,200).length,0)
  w.history(true);assert.deepEqual(w.doc.layers,saved)
})

test("Absolute seed repeats at cell seams, unaffected by fill order, selection crop or denominators",()=>{
  const a=fresh(2),b=fresh(),c=fresh()
  b.doc.origin[0]++
  const mix={density:68,clustering:73,seed:4294967295,weights:{treeMix:8,grass:25,shrubs:12}}
  apply(a,brush(a,mix),"fill",[224,12,64,40])
  apply(b,brush(b,mix),"fill",[0,12,32,40])
  apply(c,brush(c,{...mix,seed:9}),"fill",[0,12,32,40])
  for(const k of ["0_Vegetation","0_FloorOverlay"]){
    for(let j=12;j<52;j++)for(let i=0;i<32;i++)
      assert.equal(a.tile(k,i+256,j),b.tile(k,i,j))
  }
  assert.notDeepEqual(b.doc.layers,c.doc.layers)
})

test("Seeded group weights and density hold statistically and clustering makes contiguous stands",()=>{
  function sample(clustering){
    const w=fresh()
    const s=apply(w,brush(w,{clustering,density:40,weights:{grass:75,shrubs:25}}),"fill",[0,0,240,240])
    assert.ok(Math.abs(s.changed/57600-.40)<.05)
    assert.ok(Math.abs(s.counts.grass/s.changed-.75)<.05)
    let neighbors=0
    for(let y=0;y<240;y++)for(let x=1;x<240;x++)
      if(w.tile("0_FloorOverlay",x,y)&&w.tile("0_FloorOverlay",x-1,y))neighbors++
    return neighbors
  }
  assert.ok(sample(100)>sample(0)*1.5)
})

test("A swept soft brush revisits the weaker fringe and never writes one square twice",()=>{
  const w=fresh()
  const b=brush(w,{size:13,feather:100})
  w.begin("Paint a trail")
  b.stamp(2,20);b.line(2,20,160,20)
  for(let i=2;i<=160;i++)assert.equal(w.tile("0_FloorOverlay",i,20),grass)
  const before={...b.stats}
  b.line(160,20,2,20)
  assert.deepEqual(b.stats,before)
  assert.equal(w.tx.tiles.size,b.stats.changed)
  w.cancel()
  assert.equal(w.visible(0,0,255,255).length,0)
  assert.equal(w.undoStack.length,0)
})

test("Selected rectangle and explicit fill intersect. Hard edges do not taper like the brush",()=>{
  const w=fresh()
  const b=brush(w,{shape:"circle",feather:100},{selection:[4,6,8,8]})
  assert.equal(apply(w,b,"fill",[2,5,6,4]).changed,12)
  for(const {x,y} of w.visible(0,0,255,255))assert.ok(x>=4&&x<8&&y>=6&&y<9)
  const second=brush(w,{size:20},{selection:[0,0,2,2]})
  assert.equal(apply(w,second,"stamp",3,3).changed,4)
})

test("Clear gaps include native marker trees, jumbo trees and imported trees outside a selection",()=>{
  const w=fresh()
  const anchors=[12,24,36,48]
  w.raw("0_Stack01",12,10,"vegetation_trees_01_8")
  w.raw("0_Vegetation",24,10,"jumbo_tree_01_0")
  w.raw("0_Stack05",36,10,"e_redmapleJUMBOXXL_1_3")
  w.raw("0_Furniture",48,10,"tree_pack_6")
  const b=brush(w,{spacing:3,weights:{treeMix:100}},{selection:[5,11,50,30]})
  const s=apply(w,b,"fill",[0,0,100,100])
  assert.ok(s.changed>40)
  const filled=w.visible(0,11,255,255)
  for(const {x,y} of filled){
    assert.ok(anchors.every(a=>Math.max(Math.abs(x-a),y-10)>3))
    assert.equal(w.visible(x-3,y-3,x+3,y+3).length,1)
  }
})

test("Tree spacing falls back to other enabled species without reducing the requested coverage",()=>{
  const w=fresh()
  const s=apply(w,brush(w,{spacing:3,weights:{treeMix:99,shrubs:1}}),"fill",[9,12,48,32])
  assert.equal(s.changed,48*32)
  assert.ok(s.counts.treeMix>30&&s.counts.shrubs>1000)
})

test("Spaced trees do not repeat their complete pattern in each 32-row fill band",()=>{
  const w=fresh(),b=brush(w,{weights:{treeMix:100},spacing:2})
  w.begin("Banded fill")
  for(let y=0;y<160;y+=32)b.fill([0,y,128,32])
  w.commit()
  const trees=w.visible(0,0,127,127)
  const repeated=trees.filter(({x,y})=>w.tile("0_Vegetation",x,y+32))
  assert.ok(trees.length>800&&repeated.length/trees.length<.2)
})

test("Natural-only ground, protected starts and structures survive even across imported stacks",()=>{
  const w=fresh()
  w.doc.spawn=[0,1,0]
  w.doc.rooms=[{x:1,y:1,w:1,h:1,z:0}]
  w.doc.gameplay=[{kind:"spawn",box:[2,1,1,1]}]
  w.doc.voids={"3,1":1}
  w.raw("0_Floor",4,1,"pond_4")
  w.raw("0_Floor",5,1,"blends_natural_02_5")
  w.raw("0_Walls",6,1,"walls_1")
  w.raw("0_Stack01",7,1,"location_wall_1")
  w.raw("0_Furniture",8,1,"chairs_1")
  w.raw("0_FloorOverlay",9,1,"street_trafficlines_01_2")
  w.raw("0_Floor",10,1,"blends_street_01_80")
  w.raw("0_Floor",11,1,"forest_soil_0")
  const before=structuredClone(w.doc)
  const first=apply(w,brush(w),"fill",[0,1,12,1])
  assert.equal(first.changed,1)
  assert.equal(w.tile("0_FloorOverlay",11,1),grass)
  const next=apply(w,brush(w,{naturalOnly:false,protectZones:false}),"fill",[0,1,12,1])
  assert.equal(next.changed,1)
  assert.equal(w.tile("0_FloorOverlay",10,1),grass)
  w.history();w.history()
  assert.deepEqual(w.doc,before)
})

test("Protect enabled map and native street/vehicle footprints, respecting removal and true path shape",()=>{
  const w=fresh()
  w.doc.parking=[[0,0,1,1]]
  w.doc.roads=[[1,0,1,1]]
  w.doc.gameplay=[{kind:"parking",box:[2,0,1,1]},{kind:"road",box:[3,0,1,1]},
    {kind:"zone",value:"Nav",box:[4,0,1,1]},{kind:"map",value:"Industrial",box:[5,0,1,1]},
    {kind:"biome",value:"0",box:[6,0,1,1]}]
  const reference=[{type:"ParkingStall",id:"a",box:[7,0,1,1]},
    {type:"Nav",id:"b",box:[8,0,4,4],geometry:"polyline",lineWidth:1,points:[8,0,11,3]},
    {type:"ParkingStall",id:"c",box:[12,0,1,1]}]
  w.doc.removedZones=["c"]
  const s=apply(w,brush(w,{},{reference}),"fill",[0,0,13,1])
  for(let x=0;x<=8;x++)assert.equal(w.tile("0_FloorOverlay",x,0),null)
  assert.ok(s.changed>=3)
  assert.equal(w.tile("0_FloorOverlay",12,0),grass)
  apply(w,brush(w,{protectZones:false},{reference}),"fill",[0,0,13,1])
  assert.equal(w.visible(0,0,12,0).length,13)
})

test("Water edges are protected even without the native water flag or either optional safeguard",()=>{
  const w=fresh()
  w.raw("0_FloorOverlay",4,5,"blends_natural_02_1")
  w.raw("0_Floor",5,5,"shore_1")
  w.raw("0_Stack01",6,5,"blends_natural_02_15")
  w.raw("0_Floor",7,5,"blends_natural_01_0")
  const settings={naturalOnly:false,protectZones:false,weights:{shrubs:100}}
  const s=apply(w,brush(w,settings),"fill",[4,5,4,1])
  assert.equal(s.changed,1)
  assert.equal(w.tile("0_Vegetation",7,5),bush)
})

test("Clear known native tree stages, retaining modded lookalikes and fruit bushes missing metadata",()=>{
  const w=fresh()
  const plants=["e_redmaple_1_1","e_customJUMBO_1_3","vegetation_foliage_01_12","tree_pack_6"]
  plants.forEach((id,x)=>w.raw("0_Vegetation",x,5,id))
  const s=apply(w,brush(w,{mode:"erase"}),"fill",[0,5,plants.length,1])
  assert.deepEqual(s,{changed:1,skipped:3,counts:{treeMix:1}})
  assert.deepEqual(plants.map((_,x)=>w.tile("0_Vegetation",x,5)),[null,...plants.slice(1)])
})

test("Layer locks and hidden layers protect current growth, including secondary stack slots",()=>{
  for(const state of ["locked","hidden"]){
    const w=fresh()
    w.raw("0_Stack02",7,8,grass)
    const scope={[state]:new Set(["Stack02","Vegetation"])}
    assert.equal(apply(w,brush(w,{mode:"erase"},scope),"stamp",7,8).changed,0)
    assert.equal(apply(w,brush(w,{mode:"replace"},scope),"stamp",7,8).changed,48)
    assert.equal(w.tile("0_Stack02",7,8),grass)
    assert.equal(apply(w,brush(w,{weights:{shrubs:100}},scope),"stamp",16,8).changed,0)
  }
})

test("Replace and erase edit only recognized flora, preserving native order, ground and loot",()=>{
  const w=fresh()
  const layers=["Floor","FloorOverlay","Vegetation","Stack01"]
  w.doc.vanilla={patterns:[layers],order:{"0:4,5":0}}
  w.raw("0_FloorOverlay",4,5,"blends_natural_01_33")
  w.raw("0_Vegetation",4,5,"vegetation_trees_01_10")
  w.raw("0_Stack01",4,5,grass)
  w.raw("0_Vegetation",5,5,"vegetation_foliage_01_9")
  w.raw("0_Vegetation",6,5,"vegetation_farm_01_0")
  w.raw("0_Vegetation",7,5,"f_wallvines_1_0")
  w.raw("0_Vegetation",8,5,"vegetation_groundcover_01_22")
  w.raw("0_Vegetation",9,5,"jumbo_tree_01_0")
  const before=structuredClone(w.doc)
  const box=[4,5,6,1]
  assert.equal(apply(w,brush(w),"fill",box).changed,0)
  const s=apply(w,brush(w,{mode:"replace",weights:{wildflowers:100}}),"fill",box)
  assert.equal(s.changed,3)
  assert.equal(w.tile("0_Stack01",4,5),null)
  assert.equal(w.tile("0_Vegetation",4,5),flower)
  assert.equal(w.tile("0_FloorOverlay",4,5),"blends_natural_01_33")
  w.history();assert.deepEqual(w.doc,before)
  const clear=brush(w,{mode:"erase",weights:{},excluded:[grass],spacing:5,clustering:100})
  assert.equal(apply(w,clear,"fill",box).changed,3)
  for(const x of [5,6,7])assert.equal(w.tile("0_Vegetation",x,5),before.layers["0_Vegetation"][key(x,5)])
  assert.equal(w.tile("0_FloorOverlay",4,5),"blends_natural_01_33")
  assert.deepEqual(w.doc.vanilla,before.vanilla)
})

test("Mix eraser selects exact enabled variants, including a single species within a stack",()=>{
  const w=fresh()
  w.raw("0_Vegetation",6,8,pine)
  w.raw("0_Stack01",6,8,maple)
  w.raw("0_FloorOverlay",6,8,grass)
  w.raw("0_Vegetation",7,8,"e_redmaple_1_1")
  w.raw("0_Vegetation",8,8,bush)
  w.raw("0_Vegetation",9,8,"vegetation_trees_01_8")
  const before=structuredClone(w.doc)
  const settings={mode:"erase",eraseScope:"mix",weights:{treeMix:1,shrubs:0},excluded:[pine]}
  const b=brush(w,settings)
  assert.deepEqual(b.preview(7,8),[{x:6,y:8,id:null,layer:"Stack01",group:"treeMix"}])
  assert.deepEqual(w.doc,before)
  assert.equal(apply(w,b,"stamp",7,8).changed,1)
  assert.equal(w.tile("0_Stack01",6,8),null)
  assert.equal(w.tile("0_FloorOverlay",6,8),grass)
  assert.deepEqual(w.doc.layers["0_Vegetation"],before.layers["0_Vegetation"])
  w.history()
  assert.deepEqual(w.doc,before)
  for(const override of [{weights:{}},{excluded:[pine,maple]}]){
    const b=brush(w,{...settings,...override})
    assert.equal(apply(w,b,"fill",[0,0,16,16]).changed,0)
    assert.deepEqual(w.doc,before)
  }
  assert.throws(()=>brush(w,{...settings,eraseScope:"unknown"}),/filter/)
})

test("Tree and cover erasers leave other stack slots, geometry, loot and hidden layers intact",()=>{
  const w=fresh()
  const trees=["vegetation_trees_01_11","jumbo_tree_01_0","e_redmaple_1_1",pine]
  trees.forEach((id,x)=>{
    w.raw("0_Vegetation",x,2,id)
    w.raw("0_Stack01",x,2,"vegetation_groundcover_01_23")
    w.raw("0_FloorOverlay",x,2,grass)
  })
  w.raw("0_Vegetation",4,2,"vegetation_foliage_01_9")
  w.raw("0_FloorOverlay",4,2,grass)
  w.raw("0_Vegetation",5,2,maple)
  w.raw("0_Walls",5,2,"walls_1")
  const before=structuredClone(w.doc)
  const common={mode:"erase",weights:{},excluded:[pine,grass],spacing:5,clustering:100}
  const box=[0,2,6,1]
  const treesOnly=brush(w,{...common,eraseScope:"trees"})
  assert.equal(apply(w,treesOnly,"fill",box).changed,4)
  assert.deepEqual(w.doc.layers["0_Vegetation"],{"4,2":"vegetation_foliage_01_9","5,2":maple})
  for(const k of ["0_Stack01","0_FloorOverlay","0_Walls"])assert.deepEqual(w.doc.layers[k],before.layers[k])
  w.history()
  for(const options of [{},{hidden:new Set(["FloorOverlay"])},{locked:new Set(["FloorOverlay"])}]){
    const cover=brush(w,{...common,eraseScope:"cover"},options)
    assert.equal(apply(w,cover,"fill",box).changed,4)
    assert.deepEqual(w.doc.layers["0_Vegetation"],before.layers["0_Vegetation"])
    assert.deepEqual(w.doc.layers["0_Stack01"],{})
    assert.deepEqual(w.doc.layers["0_FloorOverlay"],options.locked||options.hidden?
      before.layers["0_FloorOverlay"]:{"4,2":grass})
    w.history()
    assert.deepEqual(w.doc,before)
  }
})
