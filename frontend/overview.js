// SPDX-License-Identifier: MPL-2.0
import {familyOf,tileFamily} from "./edges.js"

// The minimap and distant view share one pixel per project square.
const layerColors = {Walls:"#744637",Windows:"#95d4d7",Frames:"#cf9462",Doors:"#e9a263",Vegetation:"#356438",Furniture:"#ad7148",Furniture2:"#915b34",Roof:"#674743",RoofGable:"#986b53",RoofTrim:"#a28271",RoofEaves:"#987766"}
export function color(id,layer){
  if(layer==="Vegetation"&&id.includes("flower"))return "#ed8db6"
  const fixed=layerColors[familyOf(layer)]
  if(fixed)return fixed
  if(/trafficlines/.test(id))return "#ffe49a"
  if(/natural_02|water/.test(id))return "#4b8faa"
  if(/natural_01_[0-7]$/.test(id))return "#c9af78"
  if(/blends_natural|grass/.test(id))return "#72944d"
  if(/street/.test(id))return "#555858"
  if(/exterior/.test(id))return "#b9ae95"
  return "#b18c66"
}

// Convert the small palette once, in the same byte order as ImageData.
const palette=new Map()
function pixel(id,layer,css=color(id,layer)){
  if(!palette.has(css)){
    const rgb=parseInt(css.slice(1),16)
    const bytes=new Uint8Array([rgb>>16,rgb>>8,rgb,255])
    palette.set(css,new Uint32Array(bytes.buffer)[0])
  }
  return palette.get(css)
}

function offset(pos,width){
  const i=pos.indexOf(",")
  return +pos.slice(0,i)+width*+pos.slice(i+1)
}

export class Overview {
  constructor(canvas){
    this.canvas=canvas
    this.pending=new Set()
    this.invalidate=(x,y)=>this.pending.add(x+y*this.world.width)
  }
  update(world,first,last,hidden,trees,catalog){
    const zones=trees?.gameplay
    const mask=world.layers.filter(l=>hidden.has(l)).join(",")
    if(this.world!==world||this.trees!==trees||this.zones!==zones||this.catalog!==catalog||
       first!==this.first||last!==this.last||mask!==this.mask||
       this.ground!==world.doc.ground){
      if(this.world!==world){
        this.world?.tileListeners.delete(this.invalidate)
        this.world=world
        world.tileListeners.add(this.invalidate)
        // A few imported squares carry a custom sprite order. Limit the
        // slower layer comparison to those positions, even on large maps.
        this.ordered=new Set()
        for(const key in world.doc.vanilla?.order)
          this.ordered.add(offset(key.slice(key.indexOf(":")+1),world.width))
      }
      this.trees=trees;this.zones=zones;this.catalog=catalog
      this.first=first;this.last=last;this.mask=mask
      this.ground=world.doc.ground
      this.voids=world.doc.voids
      this.rebuild(hidden)
      this.pending.clear()
    }else{
      // Prefab placement and history swap the entire sparse set of ground holes.
      // Brush edits within a transaction also notify us for each individual hole.
      const holes=world.doc.voids
      if(this.voids!==holes){
        for(const pos in this.voids)if(!holes?.[pos])this.pending.add(offset(pos,world.width))
        for(const pos in holes)if(!this.voids?.[pos])this.pending.add(offset(pos,world.width))
        this.voids=holes
      }
      if(this.pending.size)this.patch()
    }
    return this.canvas
  }
  top(stack,x,y){
    // Dictionary insertion order can change on undo. Follow the actual
    // display order when a native stack has a door above a second wall.
    const custom=this.ordered.size&&this.ordered.has(x+y*this.world.width)
    let top,kind
    for(const name in stack){
      const layer=this.layers[name]
      if(!layer)continue
      if(custom&&top?.z===layer.z){
        const order=this.world.layersAt(x,y,layer.z)
        if(order.indexOf(layer.slot)<order.indexOf(top.slot))continue
      }else if(top&&layer.rank<top.rank)continue
      // Older wall pieces still obey the corresponding eye, including
      // when the source map uses an overflow or furniture slot.
      const family=layer.slot.startsWith("Roof")?null:tileFamily(stack[name],this.catalog)
      if(family&&this.hidden.has(family))continue
      top=layer;kind=family||layer.kind
    }
    if(!top)return 0
    const id=stack[top.name]
    if(this.trees&&(kind==="Vegetation"||kind.startsWith("Stack"))){
      const tree=this.trees.resolve(id,x,y)
      if(tree)return pixel(id,kind,tree.color)
    }
    let value=top.colors.get(id)
    if(value===undefined){
      value=pixel(id,kind)
      top.colors.set(id,value)
    }
    return value
  }
  rebuild(hidden){
    const {width,height,buckets,layers}=this.world
    const canvas=this.canvas??=document.createElement("canvas")
    if(!this.image||canvas.width!==width||canvas.height!==height){
      canvas.width=width;canvas.height=height
      this.ctx=canvas.getContext("2d")
      this.image=this.ctx.createImageData(width,height)
      this.pixels=new Uint32Array(this.image.data.buffer)
    }
    this.layers=Object.create(null)
    this.hidden=new Set(hidden)
    let rank=0
    for(let z=this.first;z<=this.last;z++)for(const layer of layers){
      const kind=familyOf(layer)
      if(hidden.has(layer)||hidden.has(kind))continue
      const name=z+"_"+layer
      this.layers[name]={name,kind,z,slot:layer,rank:++rank,colors:new Map()}
    }
    this.background=!this.first&&!hidden.has("Floor")?pixel(this.ground,"Floor"):0
    this.pixels.fill(this.background)
    for(const pos in this.voids)this.pixels[offset(pos,width)]=0
    for(const bucket of buckets.values())for(const {x,y,stack} of bucket.values()){
      const value=this.top(stack,x,y)
      if(value)this.pixels[x+y*width]=value
    }
    this.ctx.putImageData(this.image,0,0)
  }
  patch(){
    const {width,height}=this.world
    let x0=width,y0=height,x1=-1,y1=-1
    const sparse=this.pending.size<=8
    for(const n of this.pending){
      const x=n%width,y=Math.floor(n/width)
      const value=this.top(this.world.stackAt(x,y),x,y)||(this.voids?.[x+","+y]?0:this.background)
      if(value===this.pixels[n])continue
      this.pixels[n]=value
      if(sparse)this.ctx.putImageData(this.image,0,0,x,y,1,1)
      else{
        x0=Math.min(x0,x);y0=Math.min(y0,y)
        x1=Math.max(x1,x);y1=Math.max(y1,y)
      }
    }
    if(x1>=0)this.ctx.putImageData(this.image,0,0,x0,y0,x1-x0+1,y1-y0+1)
    this.pending.clear()
  }
}
