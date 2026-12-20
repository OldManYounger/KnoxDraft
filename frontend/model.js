// SPDX-License-Identifier: MPL-2.0
// Editable positions are relative to the whole project, never to the viewport.
export const LAYERS = ["Floor","FloorOverlay","Walls","Walls2","Frames","Frames2","Doors","Doors2","Windows","Windows2","Furniture","Furniture2","Vegetation","RoofGable","Roof","RoofTrim","RoofEaves"]
export const key = (x,y) => x + "," + y
export const clamp = (v,a,b) => Math.min(b,Math.max(a,v))
export const layerName = l => l.replace("FloorOverlay","Floor detail").replace("Furniture2","Furniture 2")
  .replace("RoofGable","Gables").replace("RoofTrim","Roof trim").replace("RoofEaves","Eaves")
export const rect = ([x1,y1],[x2,y2]) => [Math.min(x1,x2),Math.min(y1,y2),Math.abs(x1-x2)+1,Math.abs(y1-y2)+1]
export function inRect(x,y,[a,b,w,h]) { return x>=a && y>=b && x<a+w && y<b+h }
export function* points([a,b,w,h]) {
  for(let y=b;y<b+h;y++) for(let x=a;x<a+w;x++) yield [x,y]
}
export function* line([a,b],[c,d]) {
  const steps=Math.max(Math.abs(c-a),Math.abs(d-b),1)
  for(let i=0;i<=steps;i++) yield [Math.round(a+(c-a)*i/steps),Math.round(b+(d-b)*i/steps)]
}
export function newWorld(name,id,origin,size,ground) {
  return {version:1,name,id,origin,size,ground,spawn:[128*size[0],128*size[1],0],
    layers:{},rooms:[],parking:[],roads:[],heat:{}}
}

export class World {
  constructor(doc, changed=()=>{}) {
    this.doc=doc
    this.width=doc.size[0]*256
    this.height=doc.size[1]*256
    this.changed=changed
    this.undoStack=[]
    this.redoStack=[]
    this.buckets=new Map()
    // Subscribers see previews as well as history replay, independently of saves.
    this.tileListeners=new Set()
    this.revision=0
    this.counts={}
    this.proceduralCount=Object.keys(doc.proceduralTrees??{}).length
    this.minZ=doc.vanilla?-32:-2
    this.maxZ=doc.vanilla?31:7
    const extra=new Set(Object.keys(doc.layers).map(k=>k.split("_")[1]).filter(l=>l.startsWith("Stack")))
    this.layers=[...LAYERS,...[...extra].sort()]
    this.orders=new WeakMap()
    for(const [layer,dict] of Object.entries(doc.layers)) {
      this.counts[layer]=Object.keys(dict).length
      for(const [p,id] of Object.entries(dict)){
        const [x,y]=p.split(",").map(Number)
        this.index(layer,x,y,id)
      }
    }
  }
  layersAt(x,y,z){
    const v=this.doc.vanilla
    const pattern=v?.patterns?.[v.order?.[z+":"+key(x,y)]]
    if(!Array.isArray(pattern))return this.layers
    // Imported patterns repeat across thousands of squares and are immutable.
    if(!this.orders.has(pattern)){
      // Keep native slots in order. New layers must agree with the exporter,
      // e.g. a second wall belongs before the original frame and door.
      const order=[...pattern]
      for(const l of this.layers)if(!pattern.includes(l)){
        const rank=this.layers.indexOf(l)
        const at=order.findIndex(slot=>this.layers.indexOf(slot)>rank)
        if(at<0)order.push(l)
        else order.splice(at,0,l)
      }
      this.orders.set(pattern,order)
    }
    return this.orders.get(pattern)
  }
  inside(x,y){return x>=0 && y>=0 && x<this.width && y<this.height}
  absolute(x,y){return [x+this.doc.origin[0]*256,y+this.doc.origin[1]*256]}
  stackAt(x,y){return this.buckets.get((x>>4)+64*(y>>4))?.get(x+1024*y)?.stack}
  tileChanged(x,y){
    for(const listener of this.tileListeners)listener(x,y)
  }
  // Only iterate occupied 16x16 chunks intersecting the current camera.
  index(layer,x,y,id) {
    const b=(x>>4)+64*(y>>4), n=x+1024*y
    if(!this.buckets.has(b)) this.buckets.set(b,new Map())
    const chunk=this.buckets.get(b)
    if(id){
      if(!chunk.has(n))chunk.set(n,{x,y,stack:{}})
      chunk.get(n).stack[layer]=id
    } else if(chunk.has(n)){
      const obj=chunk.get(n)
      delete obj.stack[layer]
      if(!Object.keys(obj.stack).length)chunk.delete(n)
      if(!chunk.size)this.buckets.delete(b)
    }
  }
  visible(x1,y1,x2,y2) {
    const visible=[]
    for(let y=Math.max(0,y1>>4);y<=Math.min(63,y2>>4);y++)
      for(let x=Math.max(0,x1>>4);x<=Math.min(63,x2>>4);x++){
        const chunk=this.buckets.get(x+64*y)
        if(chunk)for(const obj of chunk.values())if(obj.x>=x1&&obj.x<=x2&&obj.y>=y1&&obj.y<=y2)visible.push(obj)
      }
    return visible
  }
  tile(layer,x,y) {
    const p=key(x,y)
    return this.doc.layers[layer]?.[p] ?? (layer==="0_Floor"&&!this.doc.voids?.[p]?this.doc.ground:null)
  }
  begin(label) {
    if(!this.tx)this.tx={label,tiles:new Map(),fields:new Map()}
  }
  assign(field,value){
    if(!this.tx)throw Error("A transaction is required")
    if(!this.tx.fields.has(field))this.tx.fields.set(field,this.doc[field])
    this.doc[field]=value
  }
  // Biome choices belong to individual ground-level markers. Keep them in
  // the tile delta so a small stroke never snapshots an entire forest.
  treeBiome(layer,x,y){
    return layer==="0_Vegetation"?this.doc.proceduralTrees?.[key(x,y)]:undefined
  }
  raw(layer,x,y,id,biome) {
    if(id&&!this.doc.layers[layer]){
      const suffix=layer.split("_")[1]
      if(suffix.startsWith("Stack")&&!this.layers.includes(suffix)){
        this.layers=[...LAYERS,...[...this.layers.slice(LAYERS.length),suffix].sort()]
        this.orders=new WeakMap()
      }
    }
    const dict=this.doc.layers[layer]??={}, p=key(x,y), prev=dict[p]
    if(layer==="0_Vegetation"){
      const before=this.doc.proceduralTrees?.[p]
      if(biome!=null){
        if(before==null)this.proceduralCount++
        this.doc.proceduralTrees??={}
        this.doc.proceduralTrees[p]=biome
      }else if(before!=null){
        delete this.doc.proceduralTrees[p]
        this.proceduralCount--
        if(!this.proceduralCount)delete this.doc.proceduralTrees
      }
    }
    if(id)dict[p]=id
    else delete dict[p]
    this.counts[layer]=(this.counts[layer]||0)+Number(!!id)-Number(!!prev)
    this.index(layer,x,y,id)
    this.tileChanged(x,y)
  }
  // A normal eraser restores implicit terrain. Only an intentional cut
  // suppresses that terrain, including on imported native ground squares.
  cutFloor(x,y,z){
    if(!this.tx||![x,y,z].every(Number.isInteger)||!this.inside(x,y)||z<this.minZ||z>this.maxZ)
      throw Error("Choose a floor square inside the map.")
    this.set(z+"_Floor",x,y,null)
    if(z!==0||this.doc.voids?.[key(x,y)])return
    if(!this.tx.fields.has("voids"))this.assign("voids",{...this.doc.voids})
    this.doc.voids[key(x,y)]=1
    this.tileChanged(x,y)
  }
  set(layer,x,y,id,biome) {
    if(!this.inside(x,y))return
    if(biome!=null&&layer!=="0_Vegetation")throw Error("Procedural trees belong on Vegetation on floor 0.")
    if(layer==="0_Floor"&&id&&this.doc.voids?.[key(x,y)]){
      if(!this.tx.fields.has("voids"))this.assign("voids",{...this.doc.voids})
      delete this.doc.voids[key(x,y)]
      // Restoring implicit ground can leave the explicit tile unchanged.
      this.tileChanged(x,y)
    }
    if(layer==="0_Floor"&&id===this.doc.ground)id=null
    const prev=this.doc.layers[layer]?.[key(x,y)]??null
    const oldBiome=this.treeBiome(layer,x,y)
    if(prev===id&&oldBiome===biome)return
    const k=layer+":"+key(x,y)
    if(!this.tx.tiles.has(k))this.tx.tiles.set(k,[layer,x,y,prev,oldBiome])
    this.raw(layer,x,y,id,biome)
  }
  commit() {
    const tx=this.tx
    this.tx=null
    if(!tx||(!tx.tiles.size&&!tx.fields.size))return
    this.undoStack.push(tx)
    this.redoStack=[]
    // Bound memory for both very large fills and hundreds of small strokes.
    let changes=this.undoStack.reduce((sum,v)=>sum+v.tiles.size,0)
    while(this.undoStack.length>1&&(this.undoStack.length>100||changes>400000))
      changes-=this.undoStack.shift().tiles.size
    this.revision++
    this.changed(tx.label)
  }
  swap(tx) {
    for(const a of tx.tiles.values()){
      const [l,x,y,old,biome]=a
      a[3]=this.doc.layers[l]?.[key(x,y)]??null
      a[4]=this.treeBiome(l,x,y)
      this.raw(l,x,y,old,biome)
    }
    for(const [field,value] of tx.fields){
      tx.fields.set(field,this.doc[field])
      this.doc[field]=value
    }
  }
  cancel(){if(this.tx){this.swap(this.tx);this.tx=null}}
  history(redo=false) {
    this.cancel()
    const tx=(redo?this.redoStack:this.undoStack).pop()
    if(!tx)return
    this.swap(tx)
    ;(redo?this.undoStack:this.redoStack).push(tx)
    this.revision++
    this.changed((redo?"Redo ":"Undo ")+tx.label)
  }
  clipped([x,y,w,h]){
    const a=clamp(x,0,this.width),b=clamp(y,0,this.height)
    return [a,b,clamp(x+w,a,this.width)-a,clamp(y+h,b,this.height)-b]
  }
  paint(layer,area,id,biome){
    const box=this.clipped(area)
    if(box[2]*box[3]>131072)throw Error("Work in smaller sections of up to 131,072 squares.")
    for(const [x,y] of points(box))this.set(layer,x,y,id,biome)
  }
  fill(layer,x,y,id,limit,biome,edit) {
    if(!this.inside(x,y))return
    const read=edit?.read??((a,b)=>this.tile(layer,a,b))
    const target=read(x,y)
    const originalBiome=this.treeBiome(layer,x,y)
    if(target===id&&originalBiome===biome)return
    const todo=[x+1024*y],visited=new Set()
    while(todo.length){
      const n=todo.pop()
      if(visited.has(n))continue
      visited.add(n)
      const a=n%1024,b=n>>10
      if(!this.inside(a,b)||limit&&!inRect(a,b,limit)||read(a,b)!==target)continue
      if(this.treeBiome(layer,a,b)!==originalBiome)continue
      if(this.tx.tiles.size>=131072)throw Error("Fill is too large. Select a smaller area first.")
      if(edit)edit.write(a,b)
      else this.set(layer,a,b,id,biome)
      if(a>0)todo.push(n-1)
      if(a+1<this.width)todo.push(n+1)
      if(b>0)todo.push(n-1024)
      if(b+1<this.height)todo.push(n+1024)
    }
  }
}
