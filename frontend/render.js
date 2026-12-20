// SPDX-License-Identifier: MPL-2.0
import {clamp,line} from "./model.js"
import {Overview,color} from "./overview.js"
import {westEdge} from "./doors.js"
import {directional,edgeOf,familyOf,tileFamily} from "./edges.js"

const mint="#6ef6cf"

export class Viewport {
  constructor(canvas,mini,state,textures){
    this.canvas=canvas
    this.preview=document.querySelector("#preview")
    this.mini=mini
    this.map=new Overview()
    this.s=state
    this.tex=textures
    this.treeImages=new Map()
    this.iso=true
    this.scale=60
    this.grid=false
    this.labels=true
    this.cut=true
    this.separate=false
    this.x=124
    this.y=123
    this.lastStats={}
    this.frame=0
    this.resize=new ResizeObserver(()=>this.dirty())
    this.resize.observe(canvas)
    this.resize.observe(mini)
  }
  get world(){return this.s.world}
  dirty(reuse=false){
    // Edits and toggles invalidate the old scene even if the camera moves
    // in the same frame. Pans and sheet loads can reuse its complete portion.
    if(!reuse)this.raster=null
    this.redraw=true
    this.dirtyPreview()
  }
  dirtyPreview(){
    // A pending map change always wins over a cursor-only update in the same frame.
    if(!this.frame)this.frame=requestAnimationFrame(()=>{
      this.frame=0
      const previewOnly=!this.redraw
      this.redraw=false
      this.draw(previewOnly)
    })
  }
  home(){
    const [x,y,z]=this.world.doc.spawn
    this.x=x+.5;this.y=y+1;this.s.floor=z
    this.scale=clamp(Math.round(Math.min(this.canvas.clientWidth/14,this.canvas.clientHeight/10)),30,85)
    this.dirty()
  }
  fit(){
    const {width:w,height:h}=this.world
    this.x=w/2;this.y=h/2
    this.scale=.88*Math.min(this.w/(this.iso?(w+h)/2:w),this.h/(this.iso?(w+h)/4:h))
    this.dirty()
  }
  center(x,y){
    this.x=clamp(x,0,this.world.width)
    this.y=clamp(y,0,this.world.height)
    this.dirty(true)
  }
  zoom(factor,px=this.w/2,py=this.h/2){
    const before=this.unproject(px,py)
    this.scale=clamp(this.scale*factor,.4,192)
    const after=this.unproject(px,py)
    this.center(this.x+before[0]-after[0],this.y+before[1]-after[1])
  }
  project(x,y,z=this.s.floor){
    const a=(x-this.x)*this.scale,b=(y-this.y)*this.scale
    return this.iso?[this.w/2+(a-b)*.5,this.h/2+(a+b)*.25+(this.s.floor-z)*1.5*this.scale]:
      [this.w/2+a,this.h/2+b]
  }
  unproject(x,y,z=this.s.floor){
    const a=(x-this.w/2)/this.scale,b=(y-this.h/2)/this.scale-(this.iso?(this.s.floor-z)*1.5:0)
    return this.iso?[this.x+a+2*b,this.y-a+2*b]:[this.x+a,this.y+b]
  }
  corners(z){
    return [[0,0],[this.w,0],[this.w,this.h],[0,this.h]].map(([x,y])=>this.unproject(x,y,z))
  }
  bounds(z){
    const pts=this.corners(z)
    const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1])
    return [Math.max(0,Math.floor(Math.min(...xs))-5),Math.max(0,Math.floor(Math.min(...ys))-5),
      Math.min(this.world.width-1,Math.ceil(Math.max(...xs))+6),Math.min(this.world.height-1,Math.ceil(Math.max(...ys))+6)]
  }
  path(ctx,box,z){
    const [x,y,w,h]=box
    ctx.beginPath()
    ctx.moveTo(...this.project(x,y,z))
    ctx.lineTo(...this.project(x+w,y,z))
    ctx.lineTo(...this.project(x+w,y+h,z))
    ctx.lineTo(...this.project(x,y+h,z))
    ctx.closePath()
  }
  area(ctx,box,stroke,fill,dash=[],z){
    this.path(ctx,box,z)
    if(fill){ctx.fillStyle=fill;ctx.fill()}
    if(stroke){ctx.lineWidth=1.5;ctx.strokeStyle=stroke;ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([])}
  }
  drawSprite(ctx,id,x,y,z,kind,alpha=1,biome){
    if(!id)return
    let f=this.tex.frame(id)
    const size=this.scale
    const [u,v]=this.project(x+.5,y+.5,z)
    const tree=!f.bounds&&this.trees?.resolve(id,x,y,biome)
    const large=tree?.large
    const width=large&&this.iso?size*4:size,height=large&&this.iso?size*8:size*2
    if(u<-width||u>this.w+width||v<-size||v>this.h+height)return
    if(large){
      // A dense stand can reference the same sprite thousands of times.
      if(!this.treeImages.has(large))this.treeImages.set(large,this.tex.image(large,false,true))
      const image=this.treeImages.get(large)
      if(image){
        // Native 2x trunks line up with the bottom of the tile. Fit the full
        // sprite inside a single plan square, even for XL and XXL crowns.
        const k=this.iso?size/128:size*.97/image.height
        const w=image.width*k,h=image.height*k
        ctx.globalAlpha=alpha
        ctx.drawImage(image,u-w/2,this.iso?v+size*.25-h:v-h/2,w,h)
        ctx.globalAlpha=1
        return
      }
      if(!this.tex.missing.has(large))this.lastStats.pending=true
    }
    if(!f.bounds&&(tree||this.world.doc.vanilla)){
      const sheet=f.sheet.replace(/JUMBO(XL|XXL)?/,"")
      const visual=tree?.base||(id.startsWith("vegetation_groundcover")?
        "blends_grassoverlays_01_"+(f.index%6):sheet+"_"+f.index)
      f=this.tex.frame(visual)
    }
    if(!f.bounds){
      this.area(ctx,[x,y,1,1],"#ff839a","#bd346b99",[],z)
      return
    }
    const n=f.index
    if(!this.iso&&directional(kind)){
      const side=edgeOf(id,this.tex.catalog)||(westEdge(f.props,n)?"W":"N")
      ctx.globalAlpha=alpha
      ctx.fillStyle=color(id,kind)
      const t=Math.max(3,size*.14)
      if(side!=="W")ctx.fillRect(u-size/2,v-size/2,size,t)
      if(side!=="N")ctx.fillRect(u-size/2,v-size/2,t,size)
      ctx.globalAlpha=1
      return
    }
    const slot=this.tex.sprite(f)
    if(!slot){this.lastStats.pending=true;return}
    const img=slot.page.canvas
    ctx.globalAlpha=alpha
    if(!this.iso && (kind==="Floor"||kind==="FloorOverlay"||kind==="Roof")){
      ctx.save()
      ctx.translate(u,v)
      ctx.beginPath()
      ctx.rect(-size/2,-size/2,size,size)
      ctx.clip()
      ctx.transform(size/128,-size/128,size/64,size/64,0,0)
      ctx.drawImage(img,slot.x,slot.y+192,128,64,-64,-32,128,64)
      ctx.restore()
    }else if(!this.iso){
      const [l,t,r,b]=f.extent, k=size*.92/Math.max(r-l,b-t)
      const left=u-(l+r)*k/2,top=v-(t+b)*k/2
      this.planSprite(ctx,f,slot,left,top,k)
      if(f.leaf){
        const leaf=this.tex.frame(f.sheet+"_"+(n+12)),crown=this.tex.sprite(leaf)
        if(crown)this.planSprite(ctx,leaf,crown,left,top,k)
        else this.lastStats.pending=true
      }
    }else{
      const bottom=v+size*.25, left=u-size*.5
      if((kind==="Vegetation"||kind.startsWith("Furniture"))&&f.bounds[1]<192){
        ctx.fillStyle="#17271545"
        ctx.beginPath()
        ctx.ellipse(u+size*.05,v+size*.02,size*.31,size*.125,0,0,Math.PI*2);ctx.fill()
      }
      this.blit(ctx,slot,left,bottom,size)
      if(f.leaf){
        const leaf=this.tex.sprite(this.tex.frame(f.sheet+"_"+(n+12)))
        if(leaf)this.blit(ctx,leaf,left,bottom,size)
        else this.lastStats.pending=true
      }
    }
    ctx.globalAlpha=1
  }
  planSprite(ctx,frame,slot,left,top,k){
    // Each atlas slot omits its own transparent rows. Crop to that part's
    // bounds, while the trunk and canopy share a single origin and scale.
    const [x,y,r,b]=frame.bounds
    ctx.drawImage(slot.page.canvas,slot.x+x,slot.y+y,r-x,b-y,
      left+x*k,top+y*k,(r-x)*k,(b-y)*k)
  }
  blit(ctx,slot,left,bottom,size){
    const h=slot.height*size/128
    ctx.drawImage(slot.page.canvas,slot.x,slot.y+slot.top,128,slot.height,left,bottom-h,size,h)
  }
  floor(ctx,z,edges) {
    const [x0,y0,x1,y1]=this.bounds(z)
    const data=this.world.doc
    const s=this.s
    const shown=l=>!s.hidden.has(l)&&!s.hidden.has(familyOf(l))
    const allowed=this.world.layers.filter(shown)
    // An isometric viewport is a diamond in world space. Reject the corners
    // before sorting stacks or looking up art. Keep the same padding as drawSprite.
    const size=this.scale
    const overhang=this.iso&&this.trees?.art.size
    const touches=(u,v,width,height)=>u>=-width&&u<=this.w+width&&v>=-size&&v<=this.h+height&&
      (!edges||u<edges.left+width||u>edges.right-width||v<edges.top+height||v>edges.bottom-size)
    const onScreen=(x,y,stack)=>{
      const [u,v]=this.project(x+.5,y+.5,z)
      if(touches(u,v,size,2*size))return true
      // Keep the ordinary culling bounds for buildings, roads and ground.
      if(!overhang||!stack||!touches(u,v,4*size,8*size))return false
      for(const key in stack){
        const id=stack[key]
        if(id.startsWith("jumbo_tree_")&&touches(u,v,2*size,4*size))return true
        if(id.includes("JUMBO"))return true
      }
      return false
    }
    // The trunk of an XXL tree can lie well outside the viewport. Inverse
    // projection adds two world squares per tile of vertical overhang.
    const pad=overhang?15:0
    const visible=this.world.visible(x0,y0,x1+pad,y1+pad).filter(p=>onScreen(p.x,p.y,p.stack))
    this.lastStats.visible+=visible.length
    // Ground has its own pass. Only order squares with other art on this level.
    const prefix=z+"_",ground="0_Floor"
    const entries=visible.filter(p=>{
      for(const key in p.stack)if(key!==ground&&key.startsWith(prefix))return true
      return false
    }).sort((a,b)=>(a.x+a.y-b.x-b.y)||a.x-b.x)
    const draw=(x,y,kind,id)=>{
      if(!id)return
      // Older maps keep edges in their original slots, including furniture,
      // overflow stacks and the first ground slot of a stair opening.
      const family=kind.startsWith("Roof")?null:tileFamily(id,this.tex?.catalog)
      if(family&&s.hidden.has(family))return
      if(family)kind=family
      else if(kind.startsWith("Stack")&&/^(blends_|floors_|overlay_grime_floor)/.test(id))kind="FloorOverlay"
      let alpha=1
      if(this.cut&&this.iso&&directional(kind)){
        // At a junction, only fade the edge that faces the viewer. Corner
        // caps can also sit at the far endpoint of the wall run.
        const side=edgeOf(id,this.tex.catalog),cap=side==="N"||side==="W"?0:1
        if(data.rooms.some(r=>r.z===z&&(
          (side!=="N"&&x===r.x+r.w&&y>=r.y&&y<r.y+r.h+cap)||
          (side!=="W"&&y===r.y+r.h&&x>=r.x&&x<r.x+r.w+cap))))alpha=.28
      }
      this.drawSprite(ctx,id,x,y,z,kind,alpha)
    }
    if(!z&&!s.hidden.has("Floor")){
      if(!data.voids)this.area(ctx,[0,0,this.world.width,this.world.height],null,color(data.ground,"Floor"),[],0)
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
        if(onScreen(x,y))draw(x,y,"Floor",this.world.tile("0_Floor",x,y))
      }
    }
    const ids=allowed.filter(l=>l==="FloorOverlay"||(z&&l==="Floor")).map(l=>[l,prefix+l])
    for(const item of entries)for(const [l,k] of ids){
      if(item.stack[k])draw(item.x,item.y,l,item.stack[k])
    }
    if(this.grid && this.scale>=12 && z===s.floor)this.lines(ctx,1,"#18272250")
    const orders=new Map()
    for(const item of entries){
      const order=data.vanilla?this.world.layersAt(item.x,item.y,z):allowed
      let keys=orders.get(order)
      if(!keys){
        keys=order.filter(l=>l!=="Floor"&&l!=="FloorOverlay"&&shown(l)).map(l=>[familyOf(l),prefix+l])
        orders.set(order,keys)
      }
      for(const [l,k] of keys){
        const id=item.stack[k]
        if(id)draw(item.x,item.y,l,id)
      }
    }
  }
  lines(ctx,step,stroke){
    const [x0,y0,x1,y1]=this.bounds(this.s.floor)
    ctx.beginPath()
    for(let x=Math.ceil(x0/step)*step;x<=x1+1;x+=step){
      ctx.moveTo(...this.project(x,y0));ctx.lineTo(...this.project(x,y1+1))
    }
    for(let y=Math.ceil(y0/step)*step;y<=y1+1;y+=step){
      ctx.moveTo(...this.project(x0,y));ctx.lineTo(...this.project(x1+1,y))
    }
    ctx.strokeStyle=stroke;ctx.lineWidth=step===1?.75:1.5;ctx.stroke()
  }
  overview(){
    const first=this.separate?this.s.floor:Math.min(0,this.s.floor)
    return this.map.update(this.world,first,this.s.floor,this.s.hidden,this.trees,this.tex.catalog)
  }
  minimap(){
    const world=this.world,dpr=window.devicePixelRatio||1
    const w=this.mini.clientWidth,h=this.mini.clientHeight
    const width=Math.round(w*dpr),height=Math.round(h*dpr)
    if(this.mini.width!==width||this.mini.height!==height){
      this.mini.width=width;this.mini.height=height
    }
    const c=this.mini.getContext("2d")
    c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h)
    const k=this.miniScale=Math.min(w/world.width,h/world.height)*.96
    const ox=this.miniX=(w-k*world.width)/2,oy=this.miniY=(h-k*world.height)/2
    c.translate(ox,oy)
    c.drawImage(this.overview(),0,0,world.width*k,world.height*k)
    c.strokeStyle="#ffffff80";c.lineWidth=1
    for(let x=0;x<world.width;x+=256)for(let y=0;y<world.height;y+=256)c.strokeRect(x*k,y*k,256*k,256*k)
    c.fillStyle="#ffcc63"
    for(const r of world.doc.rooms)c.fillRect(r.x*k,r.y*k,Math.max(3,r.w*k),Math.max(3,r.h*k))
    c.beginPath()
    for(const [x,y] of this.corners())c.lineTo(x*k,y*k)
    c.closePath()
    c.strokeStyle="#092e2b";c.lineWidth=3;c.stroke()
    c.strokeStyle="#91ffe6";c.lineWidth=1.5;c.stroke()
    c.fillStyle="#7cffdf38";c.fill()
  }
  pin(ctx){
    const [x,y,z]=this.world.doc.spawn
    if(z!==this.s.floor||!this.labels)return
    const [u,v]=this.project(x+.5,y+.5,z)
    ctx.save()
    ctx.translate(u,v)
    ctx.shadowBlur=5;ctx.shadowColor="#1a2b2caa"
    ctx.beginPath();ctx.arc(0,-18,10,Math.PI*.8,Math.PI*2.2)
    ctx.lineTo(0,0);ctx.closePath();ctx.fillStyle="#ffce76";ctx.fill()
    ctx.strokeStyle="#402f1b";ctx.lineWidth=1.4;ctx.stroke()
    ctx.beginPath();ctx.arc(0,-18,3.3,0,2*Math.PI);ctx.fillStyle="#523614";ctx.fill()
    ctx.restore()
  }
  draw(previewOnly=false){
    this.treeImages.clear()
    const start=performance.now(),canvas=this.canvas
    const dpr=Math.min(2,window.devicePixelRatio||1)
    this.w=canvas.clientWidth;this.h=canvas.clientHeight
    const w=Math.round(this.w*dpr),h=Math.round(this.h*dpr)
    if(!w||!h)return
    if(canvas.width!==w||canvas.height!==h||dpr!==this.dpr){
      this.dpr=dpr
      canvas.width=this.preview.width=w
      canvas.height=this.preview.height=h
      this.raster=null
      previewOnly=false
    }
    if(!previewOnly){
      this.lastStats={visible:0}
      this.paintMap(canvas.getContext("2d"),dpr)
      this.minimap()
    }
    const c=this.preview.getContext("2d")
    c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,this.w,this.h)
    c.imageSmoothingEnabled=this.scale<128
    this.drawPreview(c)
    if(!previewOnly)this.tex.trim()
    this.lastStats.ms=performance.now()-start
    this.lastStats.previewOnly=previewOnly
    this.onDraw?.()
  }
  paintMap(c,dpr){
    this.trees?.update()
    const {canvas,scale,iso,raster:prev}=this
    const {width:w,height:h}=canvas
    const [x,y]=this.project(0,0)
    // At wide zoom thousands of sprites overlap consecutive frames. Scroll the
    // existing canvas by whole device pixels, keeping its fractional remainder
    // in the origin so it never drifts on fractional zoom or high-DPI monitors.
    const reuse=scale>=9&&this.w*this.h>1000*scale*scale&&!this.world.tx
    const next=this.raster=reuse?{x,y,scale,iso}:null
    let edges,interior
    c.save()
    c.resetTransform()
    if(next&&prev?.scale===scale&&prev.iso===iso){
      const dx=Math.round((x-prev.x)*dpr),dy=Math.round((y-prev.y)*dpr)
      // A sheet that was still loading when a strip came into view only
      // invalidates that strip. Retain the rest even if the pan continues.
      const [l,t,r,b]=prev.interior||[0,0,w,h]
      const left=Math.max(0,l+dx),top=Math.max(0,t+dy)
      const right=Math.min(w,r+dx),bottom=Math.min(h,b+dy)
      if(right-left>w/2&&bottom-top>h/2){
        next.x=prev.x+dx/dpr;next.y=prev.y+dy/dpr
        if(!dx&&!dy&&!prev.interior){c.restore();return}
        if(dx||dy){
          this.lastStats.shift=[dx,dy]
          c.globalCompositeOperation="copy"
          c.drawImage(canvas,dx,dy)
          c.globalCompositeOperation="source-over"
        }
        c.beginPath()
        c.rect(0,0,w,h)
        c.rect(left,top,right-left,bottom-top)
        c.clip("evenodd")
        interior=[left,top,right,bottom]
        edges={left:left?left/dpr:-Infinity,right:right<w?right/dpr:Infinity,
          top:top?top/dpr:-Infinity,bottom:bottom<h?bottom/dpr:Infinity}
      }
    }
    if(!edges)this.tex.beginScene()
    c.clearRect(0,0,w,h)
    c.setTransform(dpr,0,0,dpr,next?(next.x-x)*dpr:0,next?(next.y-y)*dpr:0)
    c.imageSmoothingEnabled=scale<128
    this.scene(c,edges)
    if(next&&this.lastStats.pending){
      if(interior)next.interior=interior
      else this.raster=null
    }
    c.restore()
  }
  scene(c,edges){
    const s=this.s,doc=this.world.doc
    const a=this.world.width,b=this.world.height
    const lod=this.scale<9
    if(lod){
      c.save()
      const [u,v]=this.project(0,0),k=this.scale
      c.translate(u,v)
      if(this.iso)c.transform(k/2,k/4,-k/2,k/4,0,0)
      else c.scale(k,k)
      c.drawImage(this.overview(),0,0)
      c.restore()
    }else{
      const first=this.separate?s.floor:Math.min(s.floor,0)
      for(let z=first;z<=s.floor;z++){
        if(z===s.floor&&z>first){c.fillStyle="#101c2770";c.fillRect(0,0,this.w,this.h)}
        this.floor(c,z,edges)
      }
    }
    if(a>256||b>256)this.lines(c,256,"#fff1b785")
    this.area(c,[0,0,a,b],"#ffe4aa99")
    if(this.labels && !s.floor && s.tool!=="zones"){
      for(const box of doc.parking)this.area(c,box,"#92cfffbb","#70b8f02e",[4,4])
    }
    if(s.tool==="room")for(const room of doc.rooms)if(room.z===s.floor){
      this.area(c,[room.x,room.y,room.w,room.h],mint,"#74fce926")
      const [px,py]=this.project(room.x+room.w/2,room.y+room.h/2)
      c.font="600 13px Segoe UI";c.textAlign="center";c.fillStyle="white";c.fillText(room.name,px,py)
    }
    this.overlay?.(c)
    if(s.tool==="inspect")this.lootMarkers?.(c)
    this.pin(c)
    if(s.selection)this.area(c,s.selection,"#fff","#50dec939",[5,3])
  }
  drawEdge(ctx,x,y,z,side,stroke){
    ctx.save()
    ctx.beginPath()
    const origin=this.project(x,y,z)
    if(side!=="W"){ctx.moveTo(...origin);ctx.lineTo(...this.project(x+1,y,z))}
    if(side!=="N"){ctx.moveTo(...origin);ctx.lineTo(...this.project(x,y+1,z))}
    ctx.lineCap="round"
    ctx.lineWidth=clamp(this.scale*.07,2,5)+2
    ctx.strokeStyle="#08171fd9"
    ctx.stroke()
    ctx.lineWidth-=2
    ctx.strokeStyle=stroke
    ctx.stroke()
    ctx.restore()
  }
  drawPreview(c){
    const s=this.s,lod=this.scale<9
    if(s.tool==="inspect"&&!s.paste)return this.lootHover?.(c)
    if(s.tool==="zones")return this.zonePreview(c)
    if(s.tool==="forest")return this.forestPreview(c)
    if(s.preview?.line){
      for(const [x,y] of line(...s.preview.line))this.area(c,[x,y,1,1],mint,"#4ee4c039")
    }else if(s.preview)this.area(c,s.preview,mint,"#4ee4c039")
    if(s.cursor&&this.world.inside(...s.cursor)&&!s.preview&&!["pan","select"].includes(s.tool)){
      const [x,y]=s.cursor
      const n=["brush","erase"].includes(s.tool)?s.size:1,off=Math.floor(n/2)
      const box=s.paste?[x,y,s.paste.w,s.paste.h]:[x-off,y-off,n,n]
      this.area(c,this.world.clipped(box),s.tool==="erase"?"#ff878e":mint,"#89ffdb33")
      if(s.tool==="brush"&&!s.paste&&!lod)this.drawSprite(c,s.tile,x,y,s.floor,s.layer,.58,s.sampleBiome)
      if(s.paste&&!lod&&s.paste.tiles.length<4000){
        for(const [a,b,id,biome] of s.paste.tiles)this.drawSprite(c,id,x+a,y+b,s.floor,s.layer,.7,biome)
      }
      const edge=s.edgePreview
      if(!s.paste&&edge&&edge.x===x&&edge.y===y&&edge.z===s.floor)
        this.drawEdge(c,x,y,s.floor,edge.side,s.tool==="erase"?"#ff878e":mint)
    }
  }
}
