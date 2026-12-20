// SPDX-License-Identifier: MPL-2.0
// Tile definitions and thumbnails are indexed locally. No requests leave the workstation.
import {doorTile} from "./doors.js"
import {mediaPath} from "./session.js"
const aliases = {
  // The second switch style swaps the east and south slots.
  lighting_indoor_01_0:"Switch 1 N",lighting_indoor_01_1:"Switch 1 W",
  lighting_indoor_01_2:"Switch 1 E",lighting_indoor_01_3:"Switch 1 S",
  lighting_indoor_01_4:"Switch 2 N",lighting_indoor_01_5:"Switch 2 W",
  lighting_indoor_01_7:"Switch 2 E",lighting_indoor_01_6:"Switch 2 S",
  blends_natural_01_32:"Meadow grass", blends_natural_01_16:"Dark grass",
  blends_natural_01_48:"Dry grass", blends_natural_01_0:"Sand",
  blends_natural_01_64:"Earth", blends_street_01_80:"Asphalt", blends_street_01_96:"Pavement",
  floors_exterior_tilesandstone_01_0:"Concrete",floors_interior_tilesandwood_01_45:"Oak boards",
  e_virginiapine_1_3:"Virginia pine",e_redmaple_1_3:"Red maple", f_bushes_1_71:"Hedge",
  f_flowerbed_1_0:"Pink flowers",f_flowerbed_1_1:"Blue flowers", f_bushes_1_65:"Lilac bush",
  fencing_01_5:"Picket fence", walls_exterior_house_01_17:"Brick wall", fixtures_doors_02_5:"Front door",
  fixtures_windows_01_57:"Window",furniture_seating_indoor_03_40:"Armchair",
  furniture_shelving_01_23:"Shelf", furniture_tables_low_01_2:"Coffee table",floors_interior_carpet_01_0:"Blue carpet",
  street_trafficlines_01_18:"Yellow line",blends_grassoverlays_01_0:"Tall grass"
}
export const picks = [
  "e_virginiapine_1_3","e_redmaple_1_3","f_bushes_1_71",
  "blends_natural_01_32","blends_natural_01_16","blends_natural_01_48",
  "floors_exterior_tilesandstone_01_0","blends_street_01_80","floors_interior_tilesandwood_01_45",
  "f_flowerbed_1_0","f_bushes_1_65","f_flowerbed_1_1",
  // One north wall per finish. Matching pieces supplies the other edges and openings.
  "walls_exterior_house_01_17","walls_exterior_house_01_5","walls_exterior_house_02_1","walls_exterior_house_01_33",
  "walls_interior_house_01_17","walls_interior_house_01_21","walls_interior_house_01_37","walls_interior_bathroom_01_1",
  "fencing_01_5","fixtures_windows_01_57","fixtures_doors_02_5","floors_interior_carpet_01_0",
  "furniture_seating_indoor_03_40","furniture_shelving_01_23","furniture_tables_low_01_2",
  "street_trafficlines_01_18","blends_natural_01_0","blends_street_01_96",
  "blends_grassoverlays_01_0","lighting_indoor_01_0","lighting_indoor_01_4"
]
export const splitTile = id => [id.slice(0,id.lastIndexOf("_")),+id.slice(id.lastIndexOf("_")+1)]
export function caption(id,meta,i,door=doorTile(...splitTile(id))){
  return door?.label||aliases[id]||meta?.props?.[i]?.CustomName||((meta?.label||"Unknown")+" "+i)
}
export function suggestLayer(id,catalog){
  const [name,i]=splitTile(id), meta=catalog[name], props=meta?.props[i]||{}
  // Wall decorations belong above the structure, never in its place.
  if("WallOverlay" in props||/^(walls_house_|overlay_.*wall|fixtures_overlay_)/.test(name))return "Furniture2"
  if(/overlay|trafficlines/.test(name))return "FloorOverlay"
  if(/frames/.test(name))return "Frames"
  if(doorTile(name,i))return "Doors"
  if("windowN" in props||"windowW" in props)return "Windows"
  if("doorN" in props||"doorW" in props)return "Doors"
  if("doorFrN" in props||"doorFrW" in props)return "Frames"
  if("DoorWallN" in props||"DoorWallW" in props||"WindowN" in props||"WindowW" in props)return "Walls"
  if(["WallW","WallN","WallNW","WallWTrans","WallNTrans","WallNWTrans","DoorWallNTrans","DoorWallWTrans"].some(k=>k in props))return "Walls"
  // Flower beds also carry solidfloor. Keep their underlying terrain intact.
  if(meta?.category==="Vegetation")return "Vegetation"
  if("solidfloor" in props||/^(blends|floors|street_curbs)/.test(name))return "Floor"
  if(/^roofs/.test(name))return "Roof"
  if(/^(walls|fencing)/.test(name))return "Walls"
  return {Vegetation:"Vegetation",Terrain:"Floor",Roads:"Floor",Floors:"Floor",Walls:"Walls",
    Doors:"Doors",Windows:"Windows",Roofs:"Roof",Fences:"Walls"}[meta?.category]||"Furniture"
}
export function createIndex(catalog){
  const all=[]
  for(const [name,m] of Object.entries(catalog)){
    for(const n of m.tiles){
      const id=name+"_"+n,p=m.props[n]||{}
      const door=doorTile(name,n)
      const label=caption(id,m,n,door)
      const terms=[id,label,m.label,m.category,p.GroupName,p.Material,p.Facing,p.FloorMaterial,
        ...(door?[door.detail,door.badge,aliases[id],p.Material2]:[]),...Object.keys(p)].join(" ").toLowerCase()
      all.push({id,n,label,terms,cat:m.category,door})
    }
  }
  return all
}

export class Textures {
  constructor(catalog,onLoad){
    this.catalog=catalog
    this.onLoad=onLoad
    this.cache=new Map()
    this.frames=new Map()
    this.missing=new Set()
    this.visible=new Set()
    this.pages=new Set()
    this.epoch=0
  }
  frame(id){
    if(!this.frames.has(id)){
      const [sheet,index]=splitTile(id)
      const meta=this.catalog[sheet]
      const props=meta?.props[index]||{}
      const leaf=sheet.startsWith("e_")&&sheet!=="e_virginiapine_1"&&"tree" in props&&meta.bounds[index+12]
      const bounds=meta?.bounds[index]
      // A broadleaf crown can overhang the trunk on all four sides.
      const extent=bounds&&leaf?[Math.min(bounds[0],leaf[0]),Math.min(bounds[1],leaf[1]),
        Math.max(bounds[2],leaf[2]),Math.max(bounds[3],leaf[3])]:bounds
      this.frames.set(id,{sheet,index,meta,props,bounds,extent,leaf:!!leaf})
    }
    return this.frames.get(id)
  }
  image(sheet,thumb=false,tree=false){
    const path=(tree?"/tree/":thumb?"/thumb/":"/sheet/")+encodeURIComponent(sheet)
    this.visible.add(path)
    let entry=this.cache.get(path)
    if(!entry){
      const img=new Image()
      entry={img,ok:false,thumb}
      img.onload=()=>{entry.ok=true;this.onLoad(thumb)}
      img.onerror=()=>{entry.failed=true;this.missing.add(sheet)}
      img.src=mediaPath(path)
    } else this.cache.delete(path)
    this.cache.set(path,entry)
    return entry.ok?entry.img:null
  }
  // A pan can reuse the middle of the previous frame without touching its
  // sprites. Keep that working set until the next complete scene pass.
  beginScene(){this.epoch++}
  // Keep the sprites the scene uses on small, reusable atlas pages.
  // Sampling dozens of multi-megabyte PNG sheets every frame can force Edge to
  // repeatedly decode/upload them even when those HTML images are still cached.
  sprite(frame){
    let slot=frame.slot
    if(!slot){
      const source=this.image(frame.sheet)
      if(!source)return null
      // Pack 128px columns, leaving out transparent rows above the artwork.
      // Preserve filter padding and the complete bottom diamond for plan view.
      const top=Math.min(192,Math.max(0,Math.floor((frame.bounds[1]-2)/8)*8))
      const height=256-top
      let page=this.page
      // Transparent gutters keep bilinear samples independent of the order in
      // which adjacent slots load, including across an edit followed by undo.
      if(page&&page.y+height+8>1024){page.x+=136;page.y=0}
      if(!page||page.x+136>1024){
        const canvas=document.createElement("canvas")
        canvas.width=canvas.height=1024
        page=this.page={canvas,ctx:canvas.getContext("2d"),frames:[],x:0,y:0}
        this.pages.add(page)
      }
      const x=page.x+4,y=page.y+4,n=frame.index
      page.ctx.drawImage(source,n%8*128,Math.floor(n/8)*256+top,128,height,x,y,128,height)
      slot=frame.slot={page,x,y:y-top,top,height}
      page.frames.push(frame)
      page.y+=height+8
    }
    slot.page.used=this.epoch
    return slot
  }
  trim(){
    // 32 pages = 128 MiB in RGBA. Never evict this frame's working set.
    if(this.pages.size>32){
      const cold=[...this.pages].filter(p=>p!==this.page&&p.used!==this.epoch)
      cold.sort((a,b)=>a.used-b.used)
      for(const page of cold){
        for(const f of page.frames)f.slot=null
        page.canvas.width=0
        this.pages.delete(page)
        if(this.pages.size<=32)break
      }
    }
    this.trimSheets()
  }
  trimSheets(){
    if(this.cache.size>96){
      for(const [path,entry] of this.cache){
        if((entry.ok||entry.failed)&&!this.visible.has(path))this.cache.delete(path)
        if(this.cache.size<=80)break
      }
    }
    this.visible.clear()
  }
  icon(canvas,id){
    const f=this.frame(id)
    if(!f.bounds)return
    const ctx=canvas.getContext("2d")
    const img=this.image(f.sheet,true)
    if(!img)return
    const bounds=f.extent
    const w=bounds[2]-bounds[0],h=bounds[3]-bounds[1]
    const scale=Math.min((canvas.width-8)/w,(canvas.height-6)/h)
    const x=(canvas.width-w*scale)/2-bounds[0]*scale,y=(canvas.height-h*scale)/2-bounds[1]*scale
    ctx.clearRect(0,0,canvas.width,canvas.height)
    for(const n of f.leaf?[f.index,f.index+12]:[f.index])
      ctx.drawImage(img,n%8*64,Math.floor(n/8)*128,64,128,x,y,128*scale,256*scale)
  }
}
