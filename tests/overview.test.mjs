// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test"
import assert from "node:assert/strict"
import {World,newWorld} from "../frontend/model.js"
import {Overview,color} from "../frontend/overview.js"

const grass="blends_natural_01_32",street="blends_street_01_80",water="blends_natural_02_0"
const makeDoc=(size=[1,1])=>newWorld("Test","ZM_Test",[32,46],size,grass)

// Keep a separate copy of the canvas to catch incorrect dirty rectangles.
class Canvas {
  writes=[]
  getContext(kind){assert.equal(kind,"2d");return this}
  createImageData(w,h){
    this.display=new Uint8ClampedArray(4*w*h)
    return {data:new Uint8ClampedArray(this.display.length)}
  }
  putImageData(image,dx,dy,x=0,y=0,w=this.width,h=this.height){
    assert.equal(dx,0);assert.equal(dy,0)
    this.writes.push([x,y,w,h])
    for(let j=y;j<y+h;j++){
      const i=4*(j*this.width+x)
      this.display.set(image.data.subarray(i,i+4*w),i)
    }
  }
}

function rgba(css){
  return [...css.slice(1).matchAll(/../g)].map(m=>parseInt(m[0],16)).concat(255)
}

// Straightforward reference for the former whole-document paint passes.
function check(map,world,first=0,last=0,hidden=new Set()){
  const canvas=map.update(world,first,last,hidden)
  const {width,height,doc}=world
  assert.deepEqual([canvas.width,canvas.height],[width,height])
  const expected=new Uint8ClampedArray(4*width*height)
  if(!first&&!hidden.has("Floor")){
    const bg=rgba(color(doc.ground,"Floor"))
    for(let i=0;i<expected.length;i+=4)expected.set(bg,i)
  }
  function index(pos){
    const [x,y]=pos.split(",").map(Number)
    return 4*(x+width*y)
  }
  for(const pos in doc.voids)expected.fill(0,index(pos),index(pos)+4)
  for(let z=first;z<=last;z++)for(const layer of world.layers){
    if(hidden.has(layer))continue
    const squares=doc.layers[z+"_"+layer]
    for(const pos in squares)expected.set(rgba(color(squares[pos],layer)),index(pos))
  }
  assert.ok(Buffer.from(canvas.display.buffer).equals(Buffer.from(expected.buffer)),
    "Pixel mismatch for floors "+first+"…"+last+" with hidden layers "+[...hidden])
}

test("uses global paint order across hidden, negative, upper and sparse imported layers",()=>{
  const doc=makeDoc([2,1])
  doc.vanilla={patterns:[],order:{}}
  doc.voids={"0,0":1,"255,10":1}
  doc.layers={
    "31_Walls":{"255,10":"wall"},
    "0_Stack03":{"256,10":water},
    "0_Vegetation":{"256,10":"flower","511,255":"bush"},
    "0_Stack01":{"256,10":grass},
    "0_FloorOverlay":{"256,10":"street_trafficlines_01_0"},
    "0_Floor":{"256,10":street},
    "-32_Floor":{"0,0":water},
    "1_Floor":{"511,255":street}
  }
  const w=new World(doc),canvas=new Canvas(),map=new Overview(canvas)
  const hidden=new Set()
  check(map,w)
  for(const layer of ["Stack03","Stack01","Vegetation","FloorOverlay","Floor"]){
    hidden.add(layer)
    check(map,w,0,0,hidden)
  }
  hidden.clear()
  for(const [first,last] of [[-32,-32],[0,31],[1,1],[31,31],[0,0]])check(map,w,first,last,hidden)
  const before=canvas.writes.length
  check(map,w)
  assert.equal(canvas.writes.length,before)
  assert.equal(color("flower","Vegetation"),"#ed8db6")
  assert.equal(color("street_trafficlines_01_0","FloorOverlay"),"#ffe49a")
})

test("patches previews, cancellation, commits, undo, redo and raw edits without full redraw",()=>{
  const w=new World(makeDoc()),canvas=new Canvas(),map=new Overview(canvas)
  check(map,w)
  canvas.writes.length=0
  w.begin("preview")
  w.set("0_Floor",23,8,street)
  w.set("0_Walls",23,8,"wall")
  check(map,w)
  w.set("0_Floor",23,8,water)
  check(map,w)
  assert.deepEqual(canvas.writes,[[23,8,1,1]])
  w.cancel()
  check(map,w)
  w.begin("two squares")
  w.set("0_Floor",0,0,water)
  w.set("0_Walls",255,255,"wall")
  check(map,w)
  w.commit()
  check(map,w)
  w.history()
  check(map,w)
  w.history(true)
  check(map,w)
  w.raw("0_Walls",255,255,null)
  check(map,w)
  assert.equal(canvas.writes.length,9)
  assert.ok(canvas.writes.every(([,,width,height])=>width===1&&height===1))
  w.begin("larger patch")
  w.paint("0_Floor",[32,40,16,16],street)
  w.commit()
  check(map,w)
  assert.deepEqual(canvas.writes.at(-1),[32,40,16,16])
})

test("voids, implicit ground and metadata remain consistent in history and across projects",()=>{
  const w=new World(makeDoc()),canvas=new Canvas(),map=new Overview(canvas)
  check(map,w)
  canvas.writes.length=0
  w.begin("rooms")
  w.assign("rooms",[{name:"shed",x:8,y:7,z:0,w:2,h:3}])
  w.commit()
  check(map,w)
  assert.equal(canvas.writes.length,0)
  w.begin("holes")
  w.assign("voids",{"0,0":1,"35,45":1,"1,1":1})
  w.commit()
  check(map,w)
  w.begin("restore implicit ground")
  w.set("0_Floor",0,0,grass)
  check(map,w)
  w.set("0_Floor",35,45,grass)
  check(map,w)
  w.set("0_Floor",1,1,street)
  check(map,w)
  w.commit()
  for(const redo of [false,false,true,true]){
    w.history(redo)
    check(map,w)
  }
  assert.ok(canvas.writes.every(([,,width,height])=>width===1&&height===1))
  w.begin("ground")
  w.assign("ground",water)
  check(map,w)
  w.cancel()
  check(map,w)
  const other=new World(makeDoc([1,2]))
  check(map,other)
  assert.equal(w.tileListeners.size,0)
  assert.equal(other.tileListeners.size,1)
  w.raw("0_Floor",0,0,water)
  assert.equal(map.pending.size,0)
})

test("one edit on a full-size project visits only one indexed square per overview",()=>{
  const doc=makeDoc([4,4])
  const floor=doc.layers["0_Floor"]={}
  for(let y=0;y<256;y++)for(let x=0;x<256;x++)floor[x+","+y]=street
  const w=new World(doc),canvas=new Canvas(),map=new Overview(canvas)
  const second=new Overview(new Canvas())
  map.update(w,0,0,new Set())
  second.update(w,0,0,new Set())
  assert.deepEqual(canvas.writes,[[0,0,1024,1024]])
  const stackAt=w.stackAt.bind(w)
  let reads=0
  w.stackAt=(x,y)=>{reads++;return stackAt(x,y)}
  w.buckets.values=()=>assert.fail("Unexpected traversal of all buckets")
  doc.layers["0_Floor"]=new Proxy(floor,{ownKeys(){assert.fail("Unexpected full floor traversal")}})
  w.begin("distant edit")
  w.set("0_Floor",1023,1023,water)
  w.commit()
  for(const overview of [map,second]){
    overview.update(w,0,0,new Set())
    overview.update(w,0,0,new Set())
    assert.deepEqual(overview.canvas.writes.at(-1),[1023,1023,1,1])
    assert.deepEqual([...overview.canvas.display.slice(-4)],rgba("#4b8faa"))
  }
  assert.equal(reads,2)
})
