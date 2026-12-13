// SPDX-License-Identifier: MPL-2.0
// Transform the brush by choosing a real, independently indexed game sprite.
import {splitTile} from "./assets.js"

const actions = {
  ccw:["Rotate counterclockwise", "Shift+R", "M3 4v6h6M3 10a9 9 0 1 1 2 8"],
  cw:["Rotate clockwise", "R", "M21 4v6h-6M21 10a9 9 0 1 0-2 8"],
  mirror:["Mirror across the isometric view", "X", "M12 2v3m0 4v6m0 4v3M8 5l-6 14h6ZM16 5l6 14h-6Z"]
}
const inverse = {cw:"ccw", ccw:"cw", mirror:"mirror"}

function frame(id,catalog){
  const [sheet,n]=splitTile(id), meta=catalog[sheet]
  return {meta, face:meta?.variants?.[n], props:meta?.props?.[n]||{}, visible:!!meta?.bounds?.[n]}
}

export function transform(id,action,catalog){
  const {meta,face,props,visible}=frame(id,catalog)
  if(!visible)return {reason:"The selected sprite is missing from the tile library."}
  if(meta.defined===false)return {reason:"This sheet has no game tile definitions."}
  if("SpriteGridPos" in props)return {reason:"This sprite belongs to a multi-tile object."}
  const target=face?.[action]
  if(!target||target===id)return {reason:action==="mirror"?
    "This tile has no verified mirror sprite.":"This tile has no verified rotation."}
  const next=frame(target,catalog)
  if(!next.visible||next.meta.defined===false||next.face?.[inverse[action]]!==id)
    return {reason:"The matching sprite is missing or ambiguous."}
  return {id:target}
}

export function transformShortcut(e){
  if(e.defaultPrevented||e.isComposing||e.repeat||e.ctrlKey||e.metaKey||e.altKey||
     e.target?.isContentEditable||e.target?.matches?.("input,select,textarea"))return
  const key=e.key.toLowerCase()
  if(key==="r")return e.shiftKey?"ccw":"cw"
  if(key==="x"&&!e.shiftKey)return "mirror"
}

export function installTransforms({s,tex,catalog,choose,notice}){
  const group=document.querySelector("#transforms")
  group.setAttribute("role","group")
  group.setAttribute("aria-label","Tile orientation")
  group.innerHTML='<span class="divider"></span><div class="orientation"><canvas width="72" height="64"></canvas><small></small></div>'
  const preview=group.querySelector("canvas"), label=group.querySelector("small")
  const buttons={}
  function apply(action){
    if(s.world?.tx||s.preview||document.querySelector("#scene.panning"))return
    if(s.paste)return notice("Finish or cancel the paste before changing tile orientation.")
    const next=transform(s.tile,action,catalog)
    if(!next.id)return notice(next.reason)
    choose(next.id,s.layer)
  }
  for(const [action,[title,key,path]] of Object.entries(actions)){
    const wrap=document.createElement("span"), button=document.createElement("button")
    wrap.append(button)
    button.type="button"
    button.dataset.transform=action
    button.setAttribute("aria-label",title)
    button.setAttribute("aria-keyshortcuts",key)
    button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>'
    button.onclick=()=>apply(action)
    group.append(wrap)
    buttons[action]=button
  }
  document.addEventListener("keydown",e=>{
    const action=transformShortcut(e)
    if(!action||document.querySelector("dialog[open],#menu:not([hidden])"))return
    e.preventDefault()
    apply(action)
  })
  function refresh(){
    const id=s.tile
    if(preview.dataset.tile!==id){
      preview.dataset.tile=id
      preview.getContext("2d").clearRect(0,0,preview.width,preview.height)
      const {face}=frame(id,catalog)
      label.textContent=face?.facing||(face?.mirror?"Pair":"Fixed")
      label.parentElement.title=id+"\n"+(face?.source||transform(id,"cw",catalog).reason)
      for(const [action,button] of Object.entries(buttons)){
        const target=transform(id,action,catalog)
        const [title,key]=actions[action]
        button.disabled=!target.id
        const detail=target.id||target.reason
        button.setAttribute("aria-description",detail)
        button.parentElement.title=button.title=title+" ("+key+")\n"+detail
      }
    }
    tex.icon(preview,id)
  }
  refresh()
  return refresh
}
