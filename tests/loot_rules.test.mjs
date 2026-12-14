// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {World,newWorld} from "../frontend/model.js"
import {displayedReferences} from "../frontend/zone_changes.js"
import {compartments,containersAt,roomAt,lootContext,evaluateLoot,itemGroups} from "../frontend/loot_rules.js"

const scene=fields=>new World({...newWorld("Test","KD_Test",[35,35],[2,1],"ground_0"),...fields})
const rect=(name,x,y,z=0,fields={})=>({name,x,y,z,w:3,h:3,...fields})
const native={roomVersion:1,patterns:[],order:{}}
const inspect=(w,options)=>lootContext(w,10,10,0,options)
const section=(type,procList)=>({room:"test",type,rule:{procList}})

test("compartments use tile properties, including flag-only freezers and NoFreezer",()=>{
  for(const props of [null,undefined,{},{IsFridge:""},{container:1},{container:""}])
    assert.deepEqual(compartments(props),[])
  assert.deepEqual(compartments({container:"fridge",Freezer:""}),["fridge","freezer"])
  assert.deepEqual(compartments({container:"fridge",Freezer:"",NoFreezer:""}),["fridge"])
  assert.deepEqual(compartments({Freezer:"",FreezerCapacity:"10"}),["freezer"])
  assert.deepEqual(compartments({container:"freezer",Freezer:""}),["freezer"])
  assert.deepEqual(compartments({container:"displaycase",IsFridge:""}),["displaycase"])
})

test("picking follows imported stack order, floor and visibility without hiding override sprites",()=>{
  const w=scene({
    vanilla:{...native,patterns:[["Stack01","Furniture","Furniture2"]],order:{"0:10,10":0}},
    layers:{
      "0_Stack01":{"10,10":"shelves_0"},"0_Furniture":{"10,10":"fridge_0"},
      "0_Furniture2":{"10,10":"sink_1"},"-1_Furniture":{"10,10":"crate_0"},
      "1_Furniture":{"10,10":"desk_1"}
    }
  })
  const props={fridge_0:{container:"fridge",Freezer:""},shelves_0:{container:"shelves"},
    crate_0:{container:"crate"},desk_1:{container:"desk"}}
  const pick=(z,hidden)=>containersAt(w,10,10,z,id=>compartments(props[id]),new Set(hidden))
  const before=structuredClone(w.doc)
  const ordered=pick(0)
  assert.deepEqual(ordered,[
    {layer:"Furniture",tile:"fridge_0",kind:"fridge"},
    {layer:"Furniture",tile:"fridge_0",kind:"freezer"},
    {layer:"Stack01",tile:"shelves_0",kind:"shelves"}
  ])
  assert.deepEqual(pick(0,["Furniture"]),ordered.slice(2))
  assert.deepEqual(pick(0,["Furniture","Stack01"]),[])
  assert.equal(pick(-1)[0].kind,"crate")
  assert.equal(pick(1)[0].kind,"desk")
  assert.deepEqual(containersAt(w,11,11,0,()=>["test"]),[])
  assert.deepEqual(inspect(w).forceForTiles,new Set(["sink_1","fridge_0","shelves_0","ground_0"]))
  assert.deepEqual(w.doc,before)
  assert.equal(w.revision,0)
})

test("room bounds exclude outside edges and floor holes do not imply a ground sprite",()=>{
  const low=rect("kitchen",10,10),high=rect("office",10,10,1)
  const w=scene({rooms:[low,high],voids:{"9,9":1}})
  assert.equal(roomAt(w,10,10,0),low)
  assert.equal(roomAt(w,12,12,1),high)
  for(const pos of [[13,12,0],[10,13,0],[9,11,0],[10,10,-1]])assert.equal(roomAt(w,...pos),undefined)
  const outside=lootContext(w,9,9,0)
  assert.equal(outside.room,undefined)
  assert.equal(outside.forceForTiles.size,0)
  assert.equal(outside.forceForRooms.size,0)
  assert.equal(outside.forceForItems.size,0)
})

test("building estimates follow shared edges and overlapping levels, excluding corners and cell seams",()=>{
  const w=scene({rooms:[
    rect("lobby",250,10),rect("upper",253,10,1),rect("hall",253,10),
    rect("corner",247,7),rect("nextCell",256,10),rect("floating",250,10,2),
    rect("separate",250,10,1,{group:"building-2"})
  ]})
  const result=lootContext(w,250,10,0)
  assert.equal(result.estimated,true)
  assert.deepEqual(result.forceForRooms,new Set(["lobby","hall","upper"]))
})

test("native owners link distant rooms and attachments, and separate buildings stay separate",()=>{
  const w=scene({vanilla:native,rooms:[
    rect("bathroom",10,10,0,{source:"v35_35_0"}),
    rect("motelroom",19,28,1,{source:"v35_35_1"}),
    rect("storage",13,10,0,{source:"v35_35_2"}),
    rect("attached",20,30,0,{group:"v35_35_1"}),
    rect("shop",30,30,0,{group:"building-1"}),rect("stock",35,35,0,{group:"building-1"})
  ]})
  const roomOwners={v35_35_0:"35,35/1",v35_35_1:"35,35/1",v35_35_2:"35,35/2"}
  const result=inspect(w,{roomOwners})
  assert.equal(result.estimated,false)
  assert.deepEqual(result.forceForRooms,new Set(["bathroom","motelroom","attached"]))
  assert.deepEqual(lootContext(w,20,30,0,{roomOwners}).forceForRooms,result.forceForRooms)
  assert.deepEqual(lootContext(w,30,30,0,{roomOwners}).forceForRooms,new Set(["shop","stock"]))
  assert.equal(inspect(w).estimated,true)
  assert.deepEqual(inspect(w).forceForRooms,new Set(["bathroom"]))
})

test("room furnishing overrides span a split room but not adjacent rooms, other floors or the gap",()=>{
  const w=scene({vanilla:native,rooms:[
    rect("bedroom",10,10,0,{source:"v35_35_0"}),
    rect("bedroom",16,10,0,{source:"v35_35_0"}),
    rect("bedroom",19,10,0,{source:"v35_35_1"})
  ],layers:{"0_Furniture":{"10,10":"dresser_1","14,10":"gap_1","18,12":"bed_1","19,12":"chair_1"},
    "1_Furniture":{"11,11":"upstairs_1"}}})
  const options={roomOwners:{v35_35_0:"35,35/1",v35_35_1:"35,35/1"}}
  const context=inspect(w,options)
  assert.deepEqual(context.forceForItems,new Set(["dresser_1","bed_1"]))
  assert.equal(context.forceForTiles.has("bed_1"),false)
  w.begin("Move bed");w.set("0_Furniture",18,12,null);w.commit()
  assert.equal(inspect(w,options).forceForItems.has("bed_1"),false)
  w.history()
  assert.equal(inspect(w,options).forceForItems.has("bed_1"),true)
})

test("ground zone matches use edited geometry, names and types, including from an upper storey",()=>{
  const box=[9,9,4,4]
  const w=scene({vanilla:native,gameplay:[
    {kind:"zone",value:"LootZone",name:"Student",box},
    {kind:"zone",value:"Field",name:"Outside",box:[6,6,4,4]},
    {kind:"zone",value:"Upper",name:"Upstairs",box,z:1},
    {kind:"street",value:"Main",box}
  ],removedZones:["gone"],editedZones:{
    moved:{x:35*256+9,y:35*256+9,width:4,height:4,name:"Rich",z:0,type:"ZombiesType"}
  }})
  const rows=displayedReferences([
    {id:"gone",box,type:"Forest",name:"Removed",z:0},
    {id:"moved",box:[30,30,4,4],name:"Poor",type:"ZombiesType",z:0},
    {id:"upper",box,name:"Above",type:"BuildingName",z:1},
    {id:"miss",box,type:"Region",name:"Triangle",z:0,geometry:"polygon",points:[9,9,11,9,9,11]},
    {id:"hit",box,type:"Region",name:"Park",z:0,geometry:"polygon",points:[9,9,13,9,13,13,9,13]}
  ],w.doc)
  const expected=new Set(["LootZone","Student","ZombiesType","Rich","Region","Park"])
  for(const z of [0,1,-1])assert.deepEqual(lootContext(w,10,10,z,{rows}).forceForZones,expected)
  assert.equal(lootContext(w,30,30,0,{rows}).forceForZones.size,0)
})

test("matched overrides suppress ordinary alternatives only within their own section",()=>{
  const w=scene({rooms:[rect("test",10,10),rect("hall",13,10)],
    gameplay:[{kind:"zone",value:"LootZone",name:"Rich",box:[10,10,2,2]}],
    layers:{"0_Furniture":{"10,10":"counter_1","11,11":"bed_1"},"0_Furniture2":{"10,10":"sink_1"}}})
  const data={sections:[
    section("all",[{name:"Extra"}]),
    section("counter",[
      {name:"Basic",weightChance:60,min:0,max:1},
      {name:"Furnished",forceForItems:"other_1; bed_1"},
      {name:"Area",forceForZones:"Rich;Poor"},
      {name:"Cleaning",forceForTiles:"sink_1"},
      {name:"Special",forceForRooms:"hall"},
      {name:"NoMatch",forceForTiles:"bed_1"}
    ])
  ],pools:{Basic:{rolls:2,items:["Sample",3]},Special:{rolls:1,items:["Other",4]}}}
  const result=evaluateLoot(data,inspect(w))
  assert.deepEqual(result.filter(x=>x.active).map(x=>x.name),["Extra","Furnished","Area","Cleaning","Special"])
  assert.deepEqual(result.filter(x=>x.overridden).map(x=>x.name),["Basic"])
  assert.deepEqual(result.map(x=>x.matches),[[],[],["bed_1"],["Rich"],["sink_1"],["hall"],[]])
  assert.deepEqual(result[1].selector,{name:"Basic",weightChance:60,min:0,max:1})
  assert.equal(result[5].table,data.pools.Special)
  const unforced=evaluateLoot(data,inspect(scene({})))
  assert.deepEqual(unforced.filter(x=>x.active).map(x=>x.name),["Extra","Basic"])
  assert.equal(unforced.some(x=>x.overridden),false)
})

test("direct tables and explicit empty results survive absent or inherited pool names",()=>{
  const direct={rolls:1,items:[]}
  const result=evaluateLoot({sections:[
    {room:"test",type:"other",rule:direct},section("none",[]),
    section("shelves",[null,{},{name:"Missing"},{name:"constructor"},{name:"__proto__"}])
  ],pools:{}},inspect(scene({})))
  assert.equal(result[0].active,true)
  assert.equal(result[0].table,direct)
  assert.deepEqual(result.slice(1).map(x=>x.table),[null,null,null])
  assert.deepEqual(itemGroups(null),[])
  assert.deepEqual(itemGroups(direct),[])
})

test("item groups keep repeated per-roll entries and distinct junk and bag rolls",()=>{
  const result=itemGroups({rolls:3,items:["A",3,"B",0,"A",2.5,"A",3],
    junk:{rolls:1,items:["A",9]},bags:{rolls:2,items:["C",10],junk:{rolls:4,items:["D",7]}}})
  assert.deepEqual(result.map(r=>[r.name,r.rolls]),[["Main",3],["Junk",1],["Bag contents",2],["Bag junk",4]])
  assert.deepEqual(result[0].items,new Map([["A",[3,2.5,3]],["B",[0]]]))
  assert.deepEqual(result[1].items.get("A"),[9])
  assert.equal(result.some(g=>g.invalid),false)
})

test("malformed item pairs are flagged without discarding their valid neighbors",()=>{
  const [main,junk]=itemGroups({items:["A",1,null,3,"Bad","2","B",3,"Infinite",Infinity,"Tail"],
    junk:{items:["Tail"]}})
  assert.equal(main.invalid,true)
  assert.deepEqual(main.items,new Map([["A",[1]],["B",[3]]]))
  assert.equal(junk.invalid,true)
  assert.equal(junk.items.size,0)
})
