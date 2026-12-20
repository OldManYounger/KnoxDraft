// SPDX-License-Identifier: MPL-2.0
import {key,inRect,points,rect,LAYERS} from "./model.js"
import {roofBounds,tileKey} from "./roofs.js"

const colors={flat:"#738598",outer:"#d59654",inner:"#c77481",peak:"#ffdc91",slope:"#4bafa0",manual:"#beb1ff"}
const start=canvas=>{
  const c=canvas.getContext("2d")
  c.fillStyle="#10171d"
  c.fillRect(0,0,canvas.width,canvas.height)
  return c
}

// Reuse the editor's projection, native atlas and sprite offsets, without
// changing the main camera, active level, document or undo history.
export function drawRoof(canvas,view,cells,plan){
  const ctx=start(canvas)
  if(!cells.length||!plan)return
  const box=roofBounds(cells,2),[x,y,w,h]=box
  const lo=cells.reduce((z,p)=>Math.min(z,p.z-1),view.world.maxZ),hi=plan.top
  const width=canvas.width,height=canvas.height
  const scale=Math.min((width-24)/((w+h)/2),(height-24)/((w+h)/4+1.5*(hi-lo+1)),148)
  const scene=Object.assign(Object.create(view),{w:width,h:height,x:x+w/2,y:y+h/2,
    s:{...view.s,floor:(lo+hi+1)/2},iso:true,scale,lastStats:{},trees:null})
  const absent=new Set(plan.changes.map(tileKey))
  const tiles=plan.tiles.slice()
  for(const square of view.world.visible(x,y,x+w-1,y+h-1)){
    for(const [k,id] of Object.entries(square.stack)){
      const [z,layer]=k.split("_")
      if(+z<lo||+z>hi||absent.has(k+":"+key(square.x,square.y)))continue
      if(!/^(Walls|Frames|Windows|Doors|Floor$|Stack)/.test(layer))continue
      tiles.push({x:square.x,y:square.y,z:+z,layer,id})
    }
  }
  const depth=t=>t.layer==="Floor"?-1:t.x+t.y+1
  tiles.sort((a,b)=>a.z-b.z||depth(a)-depth(b)||a.x-b.x||LAYERS.indexOf(a.layer)-LAYERS.indexOf(b.layer))
  for(const t of tiles)scene.drawSprite(ctx,t.id,t.x,t.y,t.z,t.layer)
  return scene.lastStats.pending
}

export function roofGrid(canvas,box){
  const [x,y,w,h]=box
  const unit=Math.min((canvas.width-16)/w,(canvas.height-16)/h)
  const dx=(canvas.width-w*unit)/2,dy=(canvas.height-h*unit)/2
  return {
    unit,left:a=>dx+(a-x)*unit,top:b=>dy+(b-y)*unit,
    square(e){
      const r=canvas.getBoundingClientRect()
      const zoom=Math.min(r.width/canvas.width,r.height/canvas.height)
      const a=x+Math.floor(((e.clientX-r.left-r.width/2)/zoom+canvas.width/2-dx)/unit)
      const b=y+Math.floor(((e.clientY-r.top-r.height/2)/zoom+canvas.height/2-dy)/unit)
      return inRect(a,b,box)?[a,b]:null
    }
  }
}

export function drawPlan(canvas,box,cells,plan,base,sections,index,drag,detail,overrides){
  const ctx=start(canvas)
  if(!box)return
  const {unit:u,left,top}=roofGrid(canvas,box)
  const fill=(a,b,color)=>{
    ctx.fillStyle=color
    ctx.fillRect(left(a)+1,top(b)+1,Math.max(1,u-2),Math.max(1,u-2))
  }
  const [x,y,w,h]=box
  ctx.fillStyle="#263039";ctx.fillRect(left(x),top(y),u*w,u*h)
  ctx.beginPath()
  if(u>5){
    for(let i=x;i<=x+w;i++){ctx.moveTo(left(i),top(y));ctx.lineTo(left(i),top(y+h))}
    for(let j=y;j<=y+h;j++){ctx.moveTo(left(x),top(j));ctx.lineTo(left(x+w),top(j))}
    ctx.lineWidth=1;ctx.strokeStyle="#151e24";ctx.stroke()
  }
  for(const c of cells)fill(c.x,c.y,c.z===base?"#37635e":"#48545d")
  if(plan){
    for(const s of plan.surfaces){
      if(detail?s.z!==base:s.base!==base)continue
      ctx.globalAlpha=s.extension?.55:1
      fill(s.x,s.y,colors[s.kind])
      if(s.hidden)fill(s.x,s.y,"#6d757e")
      ctx.globalAlpha=1
      if(u>21&&s.dir){
        ctx.fillStyle="#10282d";ctx.textAlign="center";ctx.textBaseline="middle"
        ctx.font="600 "+Math.min(19,Math.floor(u*.4))+"px Segoe UI"
        const label=s.kind==="peak"?(s.dir==="Quad"?"◆":s.dir==="NS"?"━":"┃"):s.dir
        ctx.fillText(label,left(s.x+.5),top(s.y+.5))
      }
    }
    if(detail)for(const t of plan.tiles){
      if(t.z!==base||!t.layer.startsWith("Roof"))continue
      if(t.kind==="manual")fill(t.x,t.y,colors.manual)
      if(t.layer==="Roof")continue
      ctx.fillStyle=t.layer==="RoofEaves"?"#5ed6ff":t.layer==="RoofTrim"?"#e7e6da":"#d58053"
      ctx.fillRect(left(t.x)+2,top(t.y)+2,Math.max(2,u*.22),Math.max(2,u*.22))
    }
  }
  if(detail)for(const t of overrides.values())if(!t.id&&t.z===base){
    if(t.layer==="Roof")fill(t.x,t.y,"#263039")
    const l=left(t.x),v=top(t.y)
    ctx.beginPath();ctx.moveTo(l+u*.28,v+u*.28);ctx.lineTo(l+u*.72,v+u*.72)
    ctx.moveTo(l+u*.72,v+u*.28);ctx.lineTo(l+u*.28,v+u*.72)
    ctx.strokeStyle="#ff8678";ctx.lineWidth=2;ctx.stroke()
  }
  function border([a,b,c,d],color){
    ctx.strokeStyle=color;ctx.lineWidth=3;ctx.strokeRect(left(a),top(b),u*c,u*d)
  }
  if(!detail)sections.forEach((s,i)=>{if(s.base===base)border(s.box,i===index?"#fff":"#d9b671")})
  if(drag){
    const region=rect(drag.from,drag.to)
    ctx.globalAlpha=.38
    for(const [a,b] of points(region))fill(a,b,"#fff")
    ctx.globalAlpha=1
    border(region,"#fff")
  }
}
