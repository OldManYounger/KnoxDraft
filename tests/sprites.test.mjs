// SPDX-License-Identifier: MPL-2.0
// Run with node --test tests/sprites.test.mjs. No DOM, GPU, or game assets required.
import {test} from "node:test"
import assert from "node:assert/strict"
import {Textures,createIndex,picks,suggestLayer} from "../frontend/assets.js"

test("Quick picks keeps only north switches while all eight directions and styles stay searchable",()=>{
  const sheet="lighting_indoor_01",tiles=[0,1,2,3,4,5,6,7,8]
  const props=tiles.map(i=>({CustomName:i===8?"Lamp":"Switch",GroupName:i<4?"Light":"The Other Light",lightswitch:""}))
  const catalog={[sheet]:{tiles,props,category:"Lighting"}}
  const index=createIndex(catalog)
  assert.deepEqual(picks.filter(id=>id.startsWith(sheet+"_")),[sheet+"_0",sheet+"_4"])
  for(const {id,n,label,terms} of index.slice(0,8)){
    assert.equal(label,"Switch "+(n<4?1:2)+" "+"NWESNWSE"[n])
    assert.ok(terms.includes("switch")&&terms.includes("light")&&terms.includes(id))
    assert.equal(suggestLayer(id,catalog),"Furniture")
  }
  assert.equal(index[8].label,"Lamp")
})

function fixture(t) {
  const requests=[], copies=[], loaded=[], catalog={}
  function install(name, value) {
    const original=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{value,configurable:true})
    t.after(()=>{
      if(original)Object.defineProperty(globalThis,name,original)
      else delete globalThis[name]
    })
  }
  install("Image",class {
    set src(path){this.path=path;requests.push(this)}
  })
  install("document",{
    createElement(tag){
      assert.equal(tag,"canvas")
      const canvas={width:0,height:0}
      const ctx={drawImage(source,...rects){copies.push({canvas,source,rects})}}
      canvas.getContext=kind=>{assert.equal(kind,"2d");return ctx}
      return canvas
    }
  })
  const tex=new Textures(catalog,thumb=>loaded.push(thumb))
  function frame(sheet,index,top=0) {
    const meta=catalog[sheet]??={props:{},bounds:{}}
    meta.bounds[index]=[0,top,128,256]
    return tex.frame(sheet+"_"+index)
  }
  function load(sheet){
    assert.equal(tex.image(sheet),null)
    const image=requests.at(-1)
    image.onload()
    return image
  }
  return {tex,frame,load,requests,copies,loaded}
}

test("source requests follow first use, with independent thumbnail and sheet readiness",t=>{
  const {tex,frame,requests,copies,loaded}=fixture(t)
  const a=frame("books&misc_01",7), b=frame("books&misc_01",8), c=frame("shelf",9)
  tex.beginScene()
  assert.equal(tex.sprite(a),null)
  assert.equal(tex.sprite(b),null)
  assert.equal(tex.sprite(c),null)
  assert.equal(tex.image(a.sheet,true),null)
  assert.deepEqual(requests.map(img=>img.path),[
    "/sheet/books%26misc_01","/sheet/shelf","/thumb/books%26misc_01"
  ])
  requests[2].onload()
  assert.equal(tex.sprite(a),null)
  assert.equal(copies.length,0)
  requests[1].onload()
  assert.ok(tex.sprite(c))
  assert.equal(tex.sprite(b),null)
  requests[0].onload()
  assert.ok(tex.sprite(b))
  assert.ok(tex.sprite(a))
  assert.deepEqual(loaded,[true,false,false])
  assert.deepEqual(copies.map(copy=>copy.source.path),[
    "/sheet/shelf","/sheet/books%26misc_01","/sheet/books%26misc_01"
  ])
})

test("native sheet crops retain all artwork, the full floor diamond, and the sprite anchor",t=>{
  const {tex,frame,load,copies}=fixture(t)
  const image=load("terrain")
  tex.beginScene()
  const heights=new Set()
  for(const [index,firstRow] of [[0,0],[7,1],[8,49],[17,123],[87,191],[96,201],[127,255]]){
    const slot=tex.sprite(frame("terrain",index,firstRow))
    const {top,height,x,y}=slot
    const copy=copies.at(-1)
    assert.equal(copy.source,image)
    assert.equal(copy.canvas,slot.page.canvas)
    assert.ok(top>=0&&top<=Math.min(firstRow,192))
    assert.equal(top+height,256)
    assert.deepEqual(copy.rects,[
      (index%8)*128, Math.floor(index/8)*256+top,128,height, x,y+top,128,height
    ])
    assert.ok(y+192>=copy.rects[5])
    assert.equal(y+192+64,copy.rects[5]+copy.rects[7])
    heights.add(height)
  }
  assert.ok(heights.size>=3,"transparent upper rows should reduce allocated height")
})

test("mixed heights pack across columns and pages without overlapping four-pixel gutters",t=>{
  const {tex,frame,load}=fixture(t)
  load("mixed")
  tex.beginScene()
  const pages=new Map()
  for(let i=0;i<240;i++){
    const {page,x,y,top,height}=tex.sprite(frame("mixed",i,[202,0,148,54,179,12,230][i%7]))
    const box={left:x-4,top:y+top-4,right:x+128+4,bottom:y+top+height+4}
    assert.ok(box.left>=0&&box.right<=page.canvas.width)
    assert.ok(box.top>=0&&box.bottom<=page.canvas.height)
    if(!pages.has(page))pages.set(page,[])
    for(const other of pages.get(page)){
      assert.ok(box.left>=other.right||box.right<=other.left||
                box.top>=other.bottom||box.bottom<=other.top,"sprite or gutter overlaps")
    }
    pages.get(page).push(box)
  }
  assert.ok(pages.size>1)
  const first=pages.values().next().value
  assert.ok(new Set(first.map(b=>b.left)).size>1)
  assert.ok(first.length>new Set(first.map(b=>b.left)).size)
})

test("an atlas slot survives source sheet eviction and subsequent scene passes",t=>{
  const {tex,frame,load,copies,requests}=fixture(t)
  load("hot")
  tex.beginScene()
  const original=tex.sprite(frame("hot",12))
  tex.trim()
  for(let i=0;i<110;i++)load("cold_"+i)
  tex.trimSheets()
  assert.equal(tex.image("hot"),null,"the original source should have been evicted")
  const issued=requests.length
  tex.beginScene()
  assert.equal(tex.sprite(tex.frame("hot_12")),original)
  tex.trim()
  assert.equal(copies.length,1)
  assert.equal(requests.length,issued)
})

test("partial pans preserve a large working set until a new full scene can evict cold pages",t=>{
  const {tex,frame,load,copies}=fixture(t)
  tex.beginScene()
  const slots=new Map()
  for(const name of ["north","south"]){
    load(name)
    for(let n=0;n<420;n++){
      const f=frame(name,n)
      slots.set(f,tex.sprite(f))
    }
  }
  const pages=new Set([...slots.values()].map(slot=>slot.page))
  assert.ok(pages.size>32,"exercise a working set larger than the 128 MiB budget")
  const first=slots.keys().next().value
  const live=slots.get(first)
  tex.trim()
  // A partial pan may only touch a strip. The rest of the scene remains live.
  tex.sprite(first)
  tex.trim()
  assert.equal(tex.pages.size,pages.size)
  for(const [f,slot] of slots)assert.equal(tex.sprite(f),slot)
  assert.equal(copies.length,slots.size)

  tex.beginScene()
  assert.equal(tex.sprite(first),live)
  tex.trim()
  assert.ok(tex.pages.size<=32)
  assert.ok(tex.pages.has(live.page))
  assert.equal(tex.sprite(first),live)
  const evicted=[...slots].find(([,slot])=>!tex.pages.has(slot.page))
  assert.ok(evicted,"at least one old page should be retired")
  const [f,old]=evicted
  const fresh=tex.sprite(f)
  assert.notEqual(fresh,old)
  assert.ok(tex.pages.has(fresh.page))
  assert.equal(copies.length,slots.size+1)
  assert.equal(tex.sprite(f),fresh)
  assert.equal(copies.length,slots.size+1)
})
