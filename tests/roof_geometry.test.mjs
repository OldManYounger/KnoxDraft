// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {roofGeometry} from "../frontend/roof_geometry.js"

const rect=(x,y,w,h)=>Array.from({length:w*h},(_,i)=>({x:x+i%w,y:y+Math.floor(i/w)}))
const at=(tiles,x,y)=>tiles.find(p=>p.x===x&&p.y===y)
const pos=p=>p.x+","+p.y
const column=(roof,x)=>roof.filter(p=>p.x===x).map(p=>p.field)
const row=(roof,y)=>roof.filter(p=>p.y===y).map(p=>p.field)

function checkSurface(cells,tiles,limit){
  const index=new Map(tiles.map(p=>[pos(p),p]))
  assert.equal(index.size,tiles.length)
  assert.deepEqual(new Set(index.keys()),new Set(cells.map(pos)))
  for(const p of tiles){
    assert.ok(p.height>=0&&p.height<=limit)
    assert.ok(p.corners.every(v=>v>=0&&v<=p.height))
    assert.equal(p.field===null,p.kind==="flat"||p.hidden)
    const east=index.get((p.x+1)+","+p.y),south=index.get(p.x+","+(p.y+1))
    assert.equal(p.exposed.includes("E"),!east)
    assert.equal(p.exposed.includes("S"),!south)
    if(east?.section===p.section){
      assert.equal(east.corners[0],p.corners[1])
      assert.equal(east.corners[3],p.corners[2])
    }
    if(south?.section===p.section){
      assert.equal(south.corners[0],p.corners[3])
      assert.equal(south.corners[1],p.corners[2])
    }
  }
}

test("gable runs and two valley joins use the B42 Rosewood 32,46 piece order",()=>{
  // The nine by seven run at local 238,43 has two four-wide projections.
  const cells=[...rect(236,43,13,7),...rect(238,39,4,4),...rect(243,39,4,4)]
  const roof=roofGeometry(cells,{style:"gable",ridge:"WE"})
  checkSurface(cells,roof,1)
  assert.deepEqual(row(roof,43).slice(2,11),[
    "InnerSlope30SE1","Slope30W2","Slope30E2","InnerSlope30SW1","Slope30N1",
    "InnerSlope30SE1","Slope30W2","Slope30E2","InnerSlope30SW1"
  ])
  assert.deepEqual(row(roof,44).slice(2,11),[
    "Slope30N2","InnerSlope30SE2","InnerSlope30SW2","Slope30N2","Slope30N2",
    "Slope30N2","InnerSlope30SE2","InnerSlope30SW2","Slope30N2"
  ])
  assert.deepEqual(column(roof,242),["Slope30N1","Slope30N2","Slope30N3",
    "Peak30NS4","Slope30S3","Slope30S2","Slope30S1"])
  const ns=roofGeometry(rect(209,180,4,9))
  assert.deepEqual(row(ns,180),["Slope30W1","Slope30W2","Slope30E2","Slope30E1"])
  assert.equal(ns[0].ridge,"NS")
})

test("hip corners, valleys, ridges and a central tip have distinct directions",()=>{
  const roof=roofGeometry(rect(-3,-3,7,7),{style:"hip"})
  for(const [x,y,d] of [[-3,-3,"NW"],[3,-3,"NE"],[-3,3,"SW"],[3,3,"SE"]]){
    assert.equal(at(roof,x,y).field,"OuterSlope30"+d+"1")
    assert.equal(at(roof,x/3,y/3).field,"OuterSlope30"+d+"3")
  }
  const tip=at(roof,0,0)
  assert.equal(tip.field,"Peak30Quad4")
  assert.equal(tip.height,3.5/6)
  assert.deepEqual(tip.corners,[0.5,0.5,0.5,0.5])
  const long=roofGeometry(rect(0,0,5,12),{style:"hip"})
  assert.equal(at(long,2,5).field,"Peak30WE3")
})

test("only the visible internal end of an odd hip ridge needs a second peak",()=>{
  for(const [w,h,x,y,dir] of [[8,7,4,3,"NS"],[7,10,3,6,"WE"]]){
    const cells=rect(0,0,w,h)
    const hip=roofGeometry(cells,{style:"hip"})
    const tips=hip.filter(p=>p.underlay)
    assert.equal(tips.length,1)
    assert.equal(tips[0],at(hip,x,y))
    assert.equal(tips[0].field,"Peak30"+dir+"4")
    assert.equal(tips[0].underlay,"Peak30Quad4")
    assert.deepEqual(tips[0].exposed,[])
    assert.ok(roofGeometry(cells,{style:"gable"}).every(p=>!p.underlay))
    assert.ok(roofGeometry(cells,{style:"hip",pitch:"standard"}).every(p=>!p.underlay))
  }
  assert.ok(roofGeometry(rect(0,0,7,7),{style:"hip"}).every(p=>!p.underlay))
})

test("L, T, U, H and offset wings share vertices and leave courtyards empty",()=>{
  const courtyard=rect(0,0,12,12).filter(({x,y})=>x<5||x>6||y<5||y>6)
  const west=rect(0,0,5,15),east=rect(10,0,5,15),bar=rect(0,0,15,5)
  for(const cells of [
    [...west,...bar],[...bar,...rect(5,2,5,13)],[...west,...east,...bar],
    [...west,...east,...rect(4,5,7,5)],[...west,...rect(4,4,9,7),...rect(9,10,4,7)],courtyard
  ]){
    const tiles=roofGeometry(cells)
    checkSurface(cells,tiles,1)
    assert.ok(tiles.every(p=>p.style==="hip"&&!p.hidden))
    assert.ok(tiles.some(p=>p.kind==="inner"))
    assert.deepEqual(tiles,roofGeometry(cells.slice().reverse()))
  }
  const ring=roofGeometry(courtyard)
  assert.equal(at(ring,4,4).field,"InnerSlope30NW1")
  assert.equal(at(ring,7,7).field,"InnerSlope30SE1")
  assert.deepEqual(at(ring,4,5).exposed,["E"])
  assert.equal(at(ring,5,5),undefined)
})

test("the height cap flattens only the center and runs continue on higher floors",()=>{
  const cells=rect(0,0,16,20)
  const low=roofGeometry(cells,{style:"hip",maxHeight:1})
  checkSurface(cells,low,1)
  const flats=low.filter(p=>p.kind==="flat")
  assert.equal(flats.length,4*8)
  assert.ok(flats.every(p=>p.warning&&p.level===1&&p.step===0))
  const high=roofGeometry(cells,{style:"hip",maxHeight:2})
  checkSurface(cells,high,2)
  assert.equal(at(high,6,6).field,"OuterSlope30NW1")
  assert.equal(at(high,7,7).level,1)
  assert.equal(at(high,7,7).field,"OuterSlope30NW2")
  assert.ok(high.every(p=>!p.warning))
})

test("separate buildings orient independently and section seams never get perimeter trim",()=>{
  const cells=[...rect(0,0,8,5),...rect(8,5,3,7),...rect(15,5,1,3)]
  const auto=roofGeometry(cells)
  assert.deepEqual(auto,roofGeometry(cells.slice().reverse()))
  assert.equal(new Set(auto.map(p=>p.component)).size,3)
  assert.equal(at(auto,0,0).ridge,"WE")
  assert.equal(at(auto,8,5).ridge,"NS")
  assert.equal(at(auto,15,5).style,"shed")
  const sections=[{box:[4,0,4,5],style:"flat"},{box:[6,0,2,5],style:"shed",shed:"E"}]
  const roof=roofGeometry(cells,{style:"gable",pitch:"shallow"},sections)
  assert.equal(new Set(roof.map(p=>p.component)).size,5)
  checkSurface(cells,roof,1)
  assert.equal(at(roof,3,2).section,-1)
  assert.deepEqual(at(roof,3,2).exposed,[])
  assert.equal(at(roof,4,2).kind,"flat")
  assert.deepEqual(at(roof,4,2).exposed,[])
  assert.equal(at(roof,6,2).section,1)
  assert.equal(at(roof,6,2).field,"ShallowSlopeE2")
  assert.deepEqual(roofGeometry([]),[])
})

test("shed cuts remain planar and shallow aprons continue with matching 30 degree runs",()=>{
  const cells=rect(0,0,7,7).filter(({x,y})=>x>2||y>2)
  for(const shed of ["N","S","W","E"]){
    const roof=roofGeometry(cells,{style:"shed",pitch:"shallow",maxHeight:2,shed})
    checkSurface(cells,roof,2)
    assert.ok(roof.every(p=>p.kind==="slope"&&p.dir===shed))
    assert.ok(roof.some(p=>p.field==="ShallowSlope"+shed+"1"))
    assert.ok(roof.some(p=>p.field==="ShallowSlope"+shed+"2"))
    assert.ok(roof.some(p=>p.field==="Slope30"+shed+"3"&&p.warning))
    assert.ok(roof.some(p=>p.level===1&&p.field==="Slope30"+shed+"1"))
  }
})

test("unsupported shallow joins use a continuous matching pitch on just that section",()=>{
  const options={pitch:"shallow",style:"hip"}
  const roof=roofGeometry(rect(0,0,12,6),options,[{box:[8,0,4,6],style:"gable"}])
  assert.ok(roof.filter(p=>p.x<8).every(p=>p.pitch==="30"&&p.warning))
  assert.deepEqual(row(roof,2).slice(8),["ShallowSlopeW1","ShallowSlopeW2","ShallowSlopeE2","ShallowSlopeE1"])
  const narrow=roofGeometry(rect(0,0,6,3),{...options,style:"gable"})
  assert.ok(narrow.every(p=>p.pitch==="30"&&p.warning))
})

test("standard art omits concealed planes and closes odd ridges with projected halves",()=>{
  const options={pitch:"standard",style:"gable",ridge:"NS",maxHeight:2}
  const gable=roofGeometry(rect(0,0,5,8),options)
  assert.deepEqual(row(gable,3),[null,null,"SlopeTwoPt5E","SlopeE2","SlopeE1"])
  assert.ok(gable.filter(p=>p.hidden).every(p=>p.dir==="W"&&p.step>0))
  const hip=roofGeometry(rect(0,0,5,8),{...options,style:"hip"})
  assert.equal(at(hip,0,0).hidden,true)
  assert.equal(at(hip,0,7).field,"CornerSW1")
  assert.equal(at(hip,4,0).field,"CornerNE1")
  assert.equal(at(hip,4,7).field,"Outer1")
  assert.equal(at(hip,2,5).field,"OuterTwoPt5")
  for(const [w,h,ridge,dir] of [[7,8,"NS","WE"],[8,7,"WE","NS"]]){
    const cells=rect(0,0,w,h)
    const ridgeTiles=roofGeometry(cells,{...options,ridge}).filter(p=>p.kind==="peak")
    assert.equal(ridgeTiles.length,8)
    for(const tip of ridgeTiles){
      assert.equal(tip.pitch,"standard")
      assert.equal(tip.field,"Peak30"+dir+"1")
      assert.equal(tip.underlay,undefined)
      assert.match(tip.warning,/half-height/)
    }
    const end=at(roofGeometry(cells,{...options,style:"hip"}),w-4,h-4)
    assert.equal(end.field,"Peak30"+dir+"1")
    assert.equal(end.underlay,"Peak30Quad1")
  }
  for(const shed of ["N","W"]){
    const roof=roofGeometry(rect(0,0,4,4),{...options,style:"shed",shed})
    assert.ok(roof.every(p=>p.warning&&!p.hidden&&p.pitch==="30"))
  }
})
