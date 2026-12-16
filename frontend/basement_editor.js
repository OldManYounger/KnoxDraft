// SPDX-License-Identifier: MPL-2.0
// B42 matches a random layout to its top stair tile. The other two steps
// extend south for a north-facing flight and east for a west-facing one.
import {basementStair} from "./zones.js"
import {checkedBox} from "./zone_changes.js"

const $=id=>document.getElementById(id)
const overlap=([x,y,w,h],[a,b,u,v])=>x<a+u&&a<x+w&&y<b+v&&b<y+h
const directions={N:"North",W:"West"}

export function fitsBasement(layout,w,h,d,x,y){
  const left=x-layout.stairx,top=y-layout.stairy
  return layout.stairDir===d&&left>=0&&top>=0&&left+layout.width<=w&&top+layout.height<=h
}

// Each layout contributes a rectangle of valid stair locations. A summed
// grid scores the candidates in one pass, even for a four-cell selection.
// Keep the landing inside the footprint whenever an indoor flight fits.
export function suggestStair(layouts,w,h,d){
  if(![w,h].every(n=>Number.isInteger(n)&&n>=2&&n<=1024))return [0,0]
  const cols=w+1,counts=new Int32Array(cols*(h+1))
  for(const r of layouts){
    if(r.stairDir!==d)continue
    const left=Math.max(0,r.stairx),top=Math.max(0,r.stairy)
    const right=Math.min(w-(d==="W"?2:0),r.stairx+w-r.width+1)
    const bottom=Math.min(h-(d==="N"?2:0),r.stairy+h-r.height+1)
    if(right<=left||bottom<=top)continue
    counts[cols*top+left]++;counts[cols*top+right]--
    counts[cols*bottom+left]--;counts[cols*bottom+right]++
  }
  let best=-1,result=[0,0]
  for(let y=0;y<h;y++){
    let count=0
    for(let x=0;x<w;x++){
      const i=y*cols+x
      if(y)counts[i]+=counts[i-cols]
      count+=counts[i]
      if(!count)continue
      const interior=(d==="W"?x:y)>0
      const score=2*(count+(interior?layouts.length:0))+Number(x>0&&y>0)
      if(score>best){best=score;result=[x,y]}
    }
  }
  return result
}

export function basementReview(entry,data,world,other){
  const {box,value,stairX,stairY,access}=entry
  const [x,y,w,h]=box
  if(!Object.hasOwn(directions,value))throw Error("Choose north or west stairs.")
  if(w<2||h<2)throw Error("Select a larger footprint for a basement. Try 10 × 10 tiles.")
  const flight=basementStair(entry)
  if(!flight||stairX<0||stairY<0||stairX+flight[2]>w||stairY+flight[3]>h)
    throw Error("Keep all three stair tiles inside the footprint.")
  const [a,b]=flight
  const landing=[a-Number(value==="W"),b-Number(value==="N")]
  if(!world.inside(...landing))throw Error("Leave a landing inside the map at the top of the stairs.")
  const [px,py,pz]=world.doc.spawn
  if(pz===0&&overlap([px,py,1,1],flight)||
      world.doc.gameplay?.some(r=>r.kind==="spawn"&&!(r.z??0)&&overlap(r.box,flight)))
    throw Error("Move the player spawn off the procedural basement stairs.")
  if(other.some(row=>overlap(row.box,box)))
    throw Error("Another basement marker overlaps this area. Move or remove it first.")
  if(world.doc.rooms.some(r=>r.z===-1&&overlap([r.x,r.y,r.w,r.h],box)))
    throw Error("There is already a room on floor −1 here. Move the marker away from the fixed basement.")
  const count=data.layouts.filter(r=>fitsBasement(r,w,h,value,stairX,stairY)).length
  if(!count)throw Error("No installed layout fits. Try Suggest stairs or enlarge the footprint.")
  let patch
  if(access){
    const t=Object.hasOwn(data.access,access)&&data.access[access]
    if(!t||t.stairDir!==value)throw Error("Choose an access style matching the stair direction.")
    patch=[a-t.stairx,b-t.stairy,t.width,t.height]
    const [u,v,p,q]=patch
    if(!world.inside(u,v)||!world.inside(u+p-1,v+q-1))
      throw Error("Keep the access style inside the project or choose plain stairs.")
  }
  return {count,flight,landing,patch}
}

function diagram(canvas,world,entry,patch){
  const g=canvas.getContext("2d")
  const [x,y,w,h]=entry.box
  const size=Math.min((canvas.width-20)/w,(canvas.height-20)/h)
  const left=(canvas.width-w*size)/2,top=(canvas.height-h*size)/2
  const fill=([a,b,u,v],color,inset=0)=>{
    g.fillStyle=color
    g.fillRect(left+(a-x)*size+inset,top+(b-y)*size+inset,u*size-2*inset,v*size-2*inset)
  }
  g.clearRect(0,0,canvas.width,canvas.height)
  fill(entry.box,"#25353c")
  g.save()
  g.beginPath();g.rect(left,top,w*size,h*size);g.clip()
  for(const r of world.doc.rooms){
    if(r.z===0&&overlap([r.x,r.y,r.w,r.h],entry.box))fill([r.x,r.y,r.w,r.h],"#4b6269")
  }
  if(size>=6){
    for(let i=x;i<x+w;i++)for(let j=y;j<y+h;j++){
      const stack=world.stackAt(i,j)
      if(stack?.["0_Furniture"]||stack?.["0_Furniture2"])fill([i,j,1,1],"#ceac81",size*.17)
    }
    g.strokeStyle="#101b23";g.lineWidth=1.5;g.beginPath()
    for(let i=1;i<w;i++){g.moveTo(left+size*i,top);g.lineTo(left+size*i,top+h*size)}
    for(let j=1;j<h;j++){g.moveTo(left,top+size*j);g.lineTo(left+w*size,top+size*j)}
    g.stroke()
  }
  if(patch)fill(patch,"#98b9ff66")
  const flight=basementStair(entry)
  if(flight){
    const [a,b]=flight
    fill(flight,"#42bfaa")
    fill([a,b,1,1],"#a1ffe0")
    if(patch){
      const [u,v,p,q]=patch
      g.strokeStyle="#98b9ff";g.lineWidth=3
      g.strokeRect(left+(u-x)*size,top+(v-y)*size,p*size,q*size)
    }
    g.translate(left+(a+.5-x)*size,top+(b+.5-y)*size)
    g.scale(size,size)
    if(entry.value==="W")g.rotate(-Math.PI/2)
    g.fillStyle="#0d2c31"
    g.beginPath();g.moveTo(0,-.33);g.lineTo(-.32,.22);g.lineTo(.32,.22);g.fill()
    for(let i=0;i<6;i++)g.fillRect(-.34,.61+i*.32,.68,.09)
  }
  g.restore()
  return (px,py)=>{
    const a=Math.floor((px-left)/size),b=Math.floor((py-top)/size)
    return a>=0&&b>=0&&a<w&&b<h?[a,b]:null
  }
}

export function mountBasementEditor(host,entry,data,world,originals,{dropdown,number,readInt,option}){
  const assets=data.basements,other=[...originals,...(world.doc.gameplay||[]).filter(r=>r.kind==="basement"&&r!==entry)]
  const [,,w,h]=entry.box
  const [a,b]=entry.stairX==null?suggestStair(assets.layouts,w,h,entry.value):[entry.stairX,entry.stairY]
  host.innerHTML='<div class="basement-grid"><div class="basement-controls">'+
    dropdown("basement-direction","Stair direction",data.options.basement,entry.value,d=>directions[d])+
    '<div class="zone-bounds">'+number("basement-x","X offset · east",a,0,w-1)+number("basement-y","Y offset · south",b,0,h-1)+'</div>'+
    '<button type="button" class="button" id="basement-suggest">Suggest stairs</button>'+
    '<label>Access style<select id="basement-access"></select></label>'+
    '<small id="basement-access-note"></small></div>'+
    '<div class="basement-plan"><canvas id="basement-preview" width="540" height="350" aria-label="Basement footprint, north up"></canvas>'+
    '<small>Click a tile to set the top step. Offsets start at 0 in the northwest corner. Blue outlines the access area.</small></div></div>'
  const direction=$("basement-direction"),sx=$("basement-x"),sy=$("basement-y")
  const select=$("basement-access"),result=$("basement-result"),canvas=$("basement-preview")
  function accessOptions(current){
    const ids=Object.keys(assets.access).filter(id=>assets.access[id].stairDir===direction.value).sort()
    select.innerHTML=option("","Plain stairs")+ids.map(id=>option(id,id)).join("")
    if(current&&!ids.includes(current))select.insertAdjacentHTML("beforeend",option(current,current+" (unavailable)"))
    select.value=current||""
  }
  function make(box){
    return {kind:"basement",box,value:direction.value,stairX:readInt("basement-x"),stairY:readInt("basement-y"),
      ...(select.value?{access:select.value}:{})}
  }
  const review=r=>basementReview(r,assets,world,other)
  let locate
  function draw(){
    const access=assets.access[select.value]
    $("basement-access-note").textContent=access?
      "Can replace ground tiles and walls in a "+access.width+" × "+access.height+" area near the stairs.":
      "Use plain stairs to avoid applying an extra access design."
    let marker,info
    try{
      const box=checkedBox(world,["zone-x","zone-y","zone-w","zone-h"].map(readInt),0)
      sx.max=box[2]-1;sy.max=box[3]-1
      marker=make(box)
      info=review(marker)
      const [x,y]=world.absolute(info.flight[0],info.flight[1])
      result.className="good"
      result.textContent=info.count+" compatible layout"+(info.count===1?"":"s")+" · Top step "+x+", "+y+
        " · Landing "+world.absolute(...info.landing).join(", ")
    }catch(err){
      result.className="error";result.textContent=err.message
    }
    $("zone-apply").disabled=!info
    if(marker)locate=diagram(canvas,world,marker,info?.patch)
    else {locate=null;canvas.getContext("2d").clearRect(0,0,canvas.width,canvas.height)}
  }
  function setStep([x,y]){sx.value=x;sy.value=y;draw()}
  function suggest(){
    const w=+$("zone-w").value,h=+$("zone-h").value
    setStep(suggestStair(assets.layouts,w,h,direction.value))
  }
  canvas.onclick=e=>{
    const r=canvas.getBoundingClientRect()
    const xy=locate?.((e.clientX-r.left)*canvas.width/r.width,(e.clientY-r.top)*canvas.height/r.height)
    if(xy)setStep(xy)
  }
  $("basement-suggest").onclick=suggest
  direction.onchange=()=>{accessOptions();suggest()}
  for(const el of [sx,sy,select,$("zone-x"),$("zone-y"),$("zone-w"),$("zone-h")])el.oninput=draw
  accessOptions(entry.access)
  draw()
  return box=>{
    const row=make(box)
    review(row)
    return row
  }
}
