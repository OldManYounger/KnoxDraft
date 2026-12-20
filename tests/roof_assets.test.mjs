// SPDX-License-Identifier: MPL-2.0
import assert from "node:assert/strict"
import {test} from "node:test"
import {World,newWorld,points} from "../frontend/model.js"
import {roofGeometry} from "../frontend/roof_geometry.js"
import {roofTile,roofAccents} from "../frontend/roof_assets.js"

const world=()=>new World(newWorld("Test","Test",[0,0],[1,1],"base_0"))
function gable(id){
  const tiles={}
  for(const f of ["E","S"]){
    for(const name of ["CapSlope30Rise","CapSlope30Fall","CapPeak30","CapShallowRise","CapShallowFall","CapRise","CapFall"])
      for(let n=1;n<=6;n++)tiles[name+f+n]=id+name+f+n
    for(const name of ["Pt5","OnePt5","TwoPt5"])tiles["Peak"+name+f]=id+"Peak"+name+f
  }
  const west=id+"West",north=id+"North"
  return {id,tiles,west,north,walls:[west,north,id+"Window"]}
}
const gables=[gable("White"),gable("Brick")]
const names=list=>Object.fromEntries(list.map(n=>[n,n]))
const palette={
  materials:[{id:"slate",eaves:{E:"e7",S:"e6",NW:"e20",SE:"e21"}}],
  gables,fascias:[{id:"taupe",tiles:{West:"f24",North:"f25",NorthWestCorner:"f26",NorthAndWest:"f27"}}],
  trim:names(Object.keys(gables[0].tiles)),
  returns:{CapSlope30FallE1:"a14",CapSlope30RiseE1:"a6",CapSlope30RiseS1:"a22",CapSlope30FallS1:"a30"},
  plain:names(["E","S","NW","SE","shallowE","shallowS","shallowEndE","shallowEndS","highE","highS","upperE","upperS"])
}

function draw(w,h,opts={},building=world(),keep=()=>true,sections=[]){
  const options={style:"gable",ridge:"WE",pitch:"30",maxHeight:2,material:"slate",...opts}
  const d=opts.overhang||0
  const cells=Array.from(points([10-d,10-d,w+2*d,h+2*d]),([x,y])=>({x,y})).filter(c=>keep(c.x,c.y))
  const surfaces=roofGeometry(cells,options,sections).map(s=>({...s,z:s.level+1,base:1,options,
    material:options.material,extension:s.x<10||s.x>=10+w||s.y<10||s.y>=10+h}))
  const result=roofAccents(surfaces,options,palette,building)
  const at=(x,y,z,layer)=>result.tiles.find(t=>t.x===x&&t.y===y&&t.z===z&&t.layer===layer)?.id
  return {...result,at}
}

test("exact lookup respects direction and safely substitutes missing half-height hip artwork",()=>{
  const material={tiles:{Slope30E2:"roofs_30_09_12",Outer2:"corner"}}
  assert.equal(roofTile(material,"Slope30E2"),"roofs_30_09_12")
  assert.equal(roofTile(material,"Slope30S2"),null)
  assert.equal(roofTile(material,null),null)
  assert.equal(roofTile(material,"constructor"),null)
  const warnings=[]
  assert.equal(roofTile(material,"OuterOnePt5",w=>warnings.push(w)),"corner")
  assert.equal(warnings.length,1)
})

test("east gable matches exterior openings, slopes, peak and lower returns without editing the map",()=>{
  const building=world()
  building.raw("0_Walls",18,11,"BrickWindow")
  const snapshot=structuredClone(building.doc)
  const {at,warnings}=draw(8,7,{},building)
  assert.deepEqual(warnings,[])
  assert.equal(at(18,10,1,"RoofGable"),"BrickCapSlope30FallE1")
  assert.equal(at(18,13,1,"RoofGable"),"BrickCapPeak30E4")
  assert.equal(at(18,16,1,"RoofGable"),"BrickCapSlope30RiseE1")
  assert.equal(at(18,16,1,"RoofTrim"),"CapSlope30RiseE1")
  assert.equal(at(18,10,0,"RoofEaves"),"a14")
  assert.equal(at(18,16,0,"RoofEaves"),"a6")
  assert.equal(at(17,17,0,"RoofEaves"),"S")
  assert.equal(at(18,17,0,"RoofEaves"),"SE")
  assert.equal(at(18,17,0,"RoofTrim"),"f26")
  assert.deepEqual(building.doc,snapshot)
})

test("south gable reverses rising and falling caps and respects manual finish",()=>{
  const {at}=draw(6,8,{ridge:"NS",gable:"Brick"})
  assert.equal(at(10,18,1,"RoofGable"),"BrickCapSlope30RiseS1")
  assert.equal(at(12,18,1,"RoofGable"),"BrickCapSlope30RiseS3")
  assert.equal(at(13,18,1,"RoofGable"),"BrickCapSlope30FallS3")
  assert.equal(at(15,18,1,"RoofGable"),"BrickCapSlope30FallS1")
  assert.equal(at(10,18,0,"RoofEaves"),"a22")
  assert.equal(at(15,18,0,"RoofEaves"),"a30")
})

test("two separate buildings on one level keep their own gables and existing fascia",()=>{
  const building=world()
  const cells=[]
  for(const a of [10,25]){
    for(const [x,y] of points([a,10,6,4]))cells.push({x,y})
    building.raw("0_Walls",a+6,11,a===10?"WhiteWest":"BrickWindow")
  }
  building.raw("0_Furniture",31,11,"fBrown")
  const config={style:"gable",ridge:"WE",pitch:"30"}
  const surfaces=roofGeometry(cells,config).map(s=>({...s,z:1,base:1,material:"slate"}))
  const brown={id:"brown",tiles:{West:"fBrown",North:"fSouth",NorthWestCorner:"fCorner",NorthAndWest:"fBoth"}}
  const {tiles}=roofAccents(surfaces,config,{...palette,fascias:[...palette.fascias,brown]},building)
  for(const [x,name,id] of [[16,"White","f24"],[31,"Brick","fBrown"]]){
    assert.equal(tiles.find(t=>t.x===x&&t.y===10&&t.kind==="gable").id,name+"CapSlope30FallE1")
    assert.equal(tiles.find(t=>t.x===x&&t.y===10&&t.kind==="fascia").id,id)
  }
})

test("inside and outside corners use dedicated fascia and shingle joints",()=>{
  const {at}=draw(8,8,{style:"hip",eaves:"shingle"},world(),(x,y)=>x<14||y<14)
  assert.equal(at(14,14,0,"RoofEaves"),"e20")
  assert.equal(at(14,14,0,"RoofTrim"),"f27")
  assert.equal(at(18,14,0,"RoofEaves"),"e21")
  assert.equal(at(14,18,0,"RoofEaves"),"e21")
  assert.equal(at(18,14,0,"RoofTrim"),"f26")
  assert.equal(at(14,18,0,"RoofTrim"),"f26")
  assert.equal(at(14,17,0,"RoofEaves"),"e7")
  assert.equal(at(17,14,0,"RoofEaves"),"e6")
})

test("full overhang moves edge trim and eaves but keeps gable and fascia at the building",()=>{
  const {at}=draw(7,4,{overhang:1})
  assert.equal(at(17,10,1,"RoofGable"),"WhiteCapSlope30FallE2")
  assert.equal(at(18,10,1,"RoofTrim"),"CapSlope30FallE2")
  assert.equal(at(16,14,0,"RoofTrim"),"f25")
  assert.equal(at(16,15,0,"RoofEaves"),"S")
  assert.equal(at(18,10,1,"RoofGable"),undefined)
})

test("shallow eaves stay at roof level and standard gables close concealed planes",()=>{
  const shallow=draw(7,4,{pitch:"shallow"}).at
  assert.equal(shallow(17,10,1,"RoofGable"),"WhiteCapShallowFallE1")
  assert.equal(shallow(16,14,1,"RoofEaves"),"shallowS")
  assert.equal(shallow(17,14,1,"RoofEaves"),"shallowEndS")
  const standard=draw(8,5,{pitch:"standard"}).at
  assert.equal(standard(18,10,1,"RoofGable"),"WhiteCapFallE1")
  assert.equal(standard(18,12,1,"RoofGable"),"WhitePeakTwoPt5E")
  assert.equal(standard(17,15,0,"RoofEaves"),"e6")
})

test("tall gables fill lower storeys and flat plateaus without lifting the wall-line fascia",()=>{
  const {at}=draw(8,16,{maxHeight:1})
  assert.equal(at(18,17,1,"RoofGable"),"WhiteWest")
  assert.equal(at(18,17,2,"RoofGable"),undefined)
  assert.equal(at(18,17,1,"RoofTrim"),"E")
  assert.equal(at(18,17,0,"RoofTrim"),"f24")
  const taller=draw(8,16,{maxHeight:2}).at
  assert.equal(taller(18,17,1,"RoofGable"),"WhiteWest")
  assert.equal(taller(18,17,2,"RoofGable"),"WhiteCapSlope30FallE2")
  assert.equal(taller(18,16,1,"RoofTrim"),"a14")
  assert.equal(taller(18,19,1,"RoofTrim"),"a6")
})

test("fractional high shed faces close with raised bands in both orientations",()=>{
  for(let n=1;n<=5;n++){
    const north=draw(6,n,{style:"shed",shed:"N"}).at
    const west=draw(n,6,{style:"shed",shed:"W"}).at
    const prefix=["","shallow","high","upper","upper",""][n]
    assert.equal(north(10,10+n,1,"RoofTrim"),prefix+"S")
    assert.equal(west(10+n,10,1,"RoofTrim"),prefix+"E")
    if(n>1)assert.equal(north(10,10+n,1,"RoofGable"),"WhiteCapPeak30S"+(2*Math.ceil(n/2)))
  }
})

test("all details can be disabled together or separately",()=>{
  const {tiles}=draw(7,5,{gable:"none",fascia:"none",eaves:"none",trim:false})
  assert.deepEqual(tiles,[])
  const gables=draw(7,5,{fascia:"none",eaves:"none",trim:false})
  assert.equal(gables.tiles.length,5)
  assert.ok(gables.tiles.every(t=>t.layer==="RoofGable"))
})

test("only a visible height difference at a section join gets caps and trim",()=>{
  const split=(base,section,overhang=0)=>draw(12,7,{...base,overhang},world(),()=>true,
    [{box:[10,10,7,7],...section}])
  const seam=t=>t.x===17&&t.y>=10&&t.y<17
  for(const overhang of [0,1]){
    const high=split({style:"flat"},{style:"gable",ridge:"WE"},overhang)
    const join=high.tiles.filter(seam)
    assert.equal(join.filter(t=>t.kind==="gable").length,7)
    assert.equal(join.filter(t=>t.kind==="trim").length,7)
    assert.ok(join.every(t=>t.z===1))
    assert.equal(high.tiles.filter(t=>t.kind==="fascia").length,12+7+1)
  }
  const aligned=split({style:"gable"},{style:"gable"})
  assert.deepEqual(aligned.tiles.filter(seam),[])
  const hidden=split({style:"gable"},{style:"flat"})
  assert.deepEqual(hidden.tiles.filter(seam),[])
  const crossing=split({style:"shed",shed:"N"},{style:"shed",shed:"S"})
  assert.ok(crossing.warnings.some(w=>w.includes("cross")))
  assert.equal(crossing.at(17,13,1,"RoofGable"),undefined)
})

test("a south-facing peak above a flat neighbor is detected even with level endpoints",()=>{
  const {at}=draw(1,8,{style:"flat"},world(),()=>true,[{box:[10,10,1,4],style:"gable",ridge:"NS"}])
  assert.equal(at(10,14,1,"RoofGable"),"WhiteCapPeak30S1")
  assert.equal(at(10,14,0,"RoofTrim"),undefined)
})
