// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {createIndex,suggestLayer} from "../frontend/assets.js"
import {parseTags,tileSets} from "../frontend/tile_sets.js"

const sheet=(props,variants)=>({tiles:Object.keys(props).map(Number),props,variants,label:"Test sheet",category:"Other"})
const slots=(...indices)=>sheet(Object.fromEntries(indices.map(i=>[i,{}])))
const ids=pieces=>pieces.map(([id])=>id)
const family=(sets,id,kind)=>sets.families(id).find(g=>g.kind===kind)
function index(catalog,data){
  const byId=new Map(createIndex(catalog).map(t=>[t.id,t]))
  return {...tileSets(catalog,byId,data),byId}
}

test("shared wall pieces keep distinct exact sets and do not merge unrelated finishes",()=>{
  const groups=[
    {kind:"wall",name:"Red brick",tags:"exterior",pieces:[
      ["wall_2","Walls & corners","West"],["shared_7","Gables","East"]]},
    {kind:"wall",name:"Gray brick",tags:"exterior",pieces:[
      ["shared_7","Gables","East"],["trim_9","Doorways","North"]]}
  ]
  const sets=index({wall:slots(2),shared:slots(7),trim:slots(9)},{groups})
  assert.deepEqual(sets.families("shared_7"),groups)
  assert.deepEqual(sets.families("wall_2"),[groups[0]])
  assert.deepEqual(sets.families("trim_9"),[groups[1]])
  assert.deepEqual(sets.fittings("shared_7"),[])
  assert.equal(sets.byId.get("trim_9").part,"North")
  assert.equal(sets.byId.get("trim_9").partSection,"Doorways")
})

test("family words extend existing ID, material, alias and door searches without changing raw definitions",()=>{
  const catalog={
    walls_exterior_house_01:sheet({17:{Material:"Brick",WallN:""},24:{WindowW:""},26:{DoorWallW:""}}),
    fixtures_doors_02:slots(5)
  }
  const snapshot=structuredClone(catalog)
  const original=createIndex(catalog)
  const {byId}=index(catalog,{groups:[{kind:"wall",name:"Chestnut",tags:"exterior facade",pieces:[
    ["walls_exterior_house_01_17","Walls & corners","North"],
    ["walls_exterior_house_01_24","Window openings","West"],
    ["walls_exterior_house_01_26","Doorways","West"]
  ]}]})
  for(const t of original){
    assert.ok(byId.get(t.id).terms.includes(t.terms))
    assert.equal(byId.get(t.id).label,t.label)
  }
  assert.match(byId.get("walls_exterior_house_01_17").terms,/chestnut exterior facade/)
  assert.match(byId.get("walls_exterior_house_01_24").terms,/window frame/)
  assert.match(byId.get("walls_exterior_house_01_26").terms,/doorframe/)
  assert.match(byId.get("fixtures_doors_02_5").terms,/front door/)
  assert.deepEqual(catalog,snapshot)
})

test("compatible window links require the matching edge and shape and only suggest closed inserts",()=>{
  const sets=index({
    opening:sheet({0:{WindowW:"",WindowShape:"3"},1:{WindowN:"",WindowShape:"3"},
      2:{WindowW:"",WindowShape:"2"},3:{WindowW:""}}),
    glass:sheet({0:{windowW:"",WindowShape:"3",IsClosedState:"",GroupName:"Oak"},
      1:{windowN:"",WindowShape:"3",IsClosedState:""},2:{windowW:"",WindowShape:"2",IsClosedState:""},
      3:{windowW:"",WindowShape:"3"},4:{windowW:"",IsClosedState:""}})
  })
  assert.deepEqual(ids(sets.fittings("opening_0")),["glass_0"])
  assert.deepEqual(ids(sets.fittings("glass_0")),["opening_0"])
  assert.deepEqual(ids(sets.fittings("opening_1")),["glass_1"])
  assert.deepEqual(ids(sets.fittings("opening_3")),["glass_4"])
  assert.deepEqual(ids(sets.fittings("glass_2")),["opening_2"])
})

const doors="fixtures_doors_02_",frames="fixtures_doors_frames_01_"
function entrance(){
  return index({
    opening:sheet({0:{DoorWallW:""},1:{DoorWallN:""}}),
    fixtures_doors_02:slots(4,5,6,7,16,17,40,41,42,43,44,45,46,47),
    fixtures_doors_frames_01:slots(0,1,24,25,26,27)
  })
}
test("doorways suggest working full-height doors and single frames on their own edge",()=>{
  const sets=entrance()
  for(const side of [0,1]){
    const leaf=doors+(4+side),frame=frames+side
    assert.deepEqual(new Set(ids(sets.fittings("opening_"+side))),new Set([leaf,frame]))
    assert.deepEqual(ids(sets.fittings(leaf)),[frame])
    assert.deepEqual(ids(sets.fittings(frame)),[leaf])
    assert.deepEqual(sets.fittings(doors+(16+side)),[])
  }
})

test("double door suggestions match each half and the reversed west frames, excluding swing artwork",()=>{
  const sets=entrance()
  for(const [n,f] of [[40,25],[44,24],[41,26],[45,27]]){
    assert.deepEqual(ids(sets.fittings(doors+n)),[frames+f])
    assert.deepEqual(ids(sets.fittings(frames+f)),[doors+n])
  }
})

test("overlays link back only to their own existing bases, without joining the sets",()=>{
  const sets=index({wall:slots(1,7),overlay:slots(4,11)},{overlays:{
    wall_1:["overlay_4","overlay_11","missing_6"],wall_7:["overlay_4"],missing_0:["overlay_11"]
  }})
  assert.deepEqual(ids(sets.fittings("wall_1")),["overlay_4","overlay_11"])
  assert.deepEqual(ids(family(sets,"overlay_4","base").pieces),["wall_1","wall_7"])
  assert.deepEqual(ids(family(sets,"overlay_11","base").pieces),["wall_1"])
  assert.match(sets.byId.get("overlay_4").terms,/overlay/)
  assert.doesNotMatch(sets.byId.get("overlay_4").terms,/facade/)
  assert.equal(family(sets,"wall_1","base"),undefined)
})

test("mirrored facade overlays stay above a wall and cutaway openings use the correct edge",()=>{
  const detail="walls_house_brick_01_MIRRORED_1"
  const catalog={walls_house_brick_01_MIRRORED:sheet({1:{FloorOverlay:"",attachedFloor:""}}),
    opening:sheet({0:{cutW:"",WindowShape:"3"},1:{WallSE:"",WindowShape:"4"}}),
    glass:sheet({0:{windowW:"",WindowShape:"3",IsClosedState:""},1:{windowN:"",WindowShape:"4",IsClosedState:""}})}
  const sets=index(catalog,{overlays:{opening_0:[detail]},groups:[
    {kind:"wall",name:"Brick",tags:"exterior",pieces:[["opening_1","Window shapes","N · 4"]]}]})
  assert.match(sets.byId.get(detail).terms,/overlay facade/)
  assert.equal(suggestLayer(detail,catalog),"Furniture2")
  assert.deepEqual(ids(sets.fittings("opening_0")),["glass_0",detail])
  assert.deepEqual(ids(sets.fittings("opening_1")),["glass_1"])
})

test("personal tags normalize punctuation, whitespace and casing, with size limits",()=>{
  assert.deepEqual(parseTags(" #Town   Hall, Kent, town hall, ,### "),["town hall","Kent"])
  assert.deepEqual(parseTags(""),[])
  assert.deepEqual(parseTags("x".repeat(40)),["x".repeat(40)])
  assert.throws(()=>parseTags("x".repeat(41)),/40/)
  assert.throws(()=>parseTags(Array.from({length:17},(_,n)=>"tag"+n).join(",")),/16/)
})

test("personal tags can be shared, replaced and removed independently of stock groups",()=>{
  const group={name:"Desk",kind:"furniture",tags:"office",pieces:[["item_1","Parts","East"],["item_3","Parts","West"]]}
  const sets=index({item:slots(1,3),decor:slots(4)},{groups:[group]})
  sets.setTags([["item_1",["Blue","blue","Front desk"]],["decor_4",["BLUE"]],["item_3",[7]],["bad_0",["Blue"]]])
  assert.deepEqual(ids(family(sets,"decor_4","tag").pieces),["item_1","decor_4"])
  assert.equal(sets.personal.size,2)
  assert.equal(sets.tagged.has("bad_0"),false)
  assert.equal(sets.tagged.has("item_3"),false)
  sets.setTags([["item_3",["Back room"]]])
  assert.equal(sets.personal.has("blue"),false)
  assert.equal(family(sets,"item_1","furniture"),group)
  assert.deepEqual(sets.families("decor_4"),[])
  sets.setTags([])
  assert.equal(sets.tagged.size,0)
  assert.equal(sets.personal.size,0)
})

test("ungrouped sprites fall back to actual sheet slots and cyclic transforms, skipping missing targets",()=>{
  const catalog={
    lone:slots(0),
    chair:sheet({0:{},3:{},8:{}},{0:{cw:"chair_3",ccw:"bad_0",facing:"N"},
      3:{cw:"chair_0",mirror:"mirror_1",facing:"W"}}),
    mirror:sheet({1:{}},{1:{mirror:"chair_3"}})
  }
  const sets=index(catalog)
  assert.deepEqual(sets.families("missing_4"),[])
  assert.deepEqual(sets.families("lone_0"),[])
  assert.deepEqual(ids(family(sets,"chair_0","sheet").pieces),["chair_0","chair_3","chair_8"])
  const variants=family(sets,"chair_0","variants")
  assert.deepEqual(ids(variants.pieces),["chair_0","chair_3","mirror_1"])
  const redundant=index(catalog,{groups:[{...variants,kind:"furniture",tags:"chair"}]})
  assert.equal(family(redundant,"chair_0","variants"),undefined)
})

test("placement hints separate wall openings, fixtures and cosmetic overlays",()=>{
  const catalog={custom:sheet({0:{WindowN:""},1:{windowN:""},2:{DoorWallW:""},3:{doorW:""},
    4:{doorFrN:""},5:{WallOverlay:""},6:{}})}
  const layers=["Walls","Windows","Walls","Doors","Frames","Furniture2","Furniture"]
  assert.deepEqual(layers.map((_,n)=>suggestLayer("custom_"+n,catalog)),layers)
  assert.equal(suggestLayer("overlay_grime_wall_01_0",catalog),"Furniture2")
  assert.equal(suggestLayer("overlay_grime_floor_01_0",catalog),"FloorOverlay")
  assert.equal(suggestLayer("street_trafficlines_01_0",catalog),"FloorOverlay")
})
