// SPDX-License-Identifier: MPL-2.0
// Session credentials stay in the editor tab. No loopback-wide cookies.
let access
export const mediaPath=path=>access?"/art/"+access.media+path:path

export async function api(path,data,binary=false,keepalive=false){
  const options={headers:{"X-Mapper":access.key},credentials:"omit",redirect:"error"}
  if(data!==undefined)Object.assign(options,{method:"POST",keepalive,body:data instanceof Blob?data:JSON.stringify(data)})
  const response=await fetch("/api/"+path,options)
  if(!response.ok)throw Error((await response.json()).error||"Request failed")
  return binary?response.blob():response.json()
}

function readLegacy(url){
  const frame=document.createElement("iframe")
  frame.hidden=true
  const origin=new URL(url).origin
  return new Promise((resolve,reject)=>{
    function finish(){
      clearTimeout(timeout)
      window.removeEventListener("message",onMessage)
      frame.remove()
    }
    function onMessage(event){
      if(event.source!==frame.contentWindow||event.origin!==origin||event.data?.kind!=="legacy")return
      finish()
      if(event.data.error)reject(Error("Old preferences unavailable."))
      else resolve(event.data.values)
    }
    const timeout=setTimeout(()=>{finish();reject(Error("Could not read old preferences."))},4000)
    window.addEventListener("message",onMessage)
    frame.src=url
    document.body.append(frame)
  })
}

export async function connect(){
  const ticket=location.hash.slice(1)
  if(ticket)history.replaceState(null,"",location.pathname)
  const storageKey="KnoxDraft.session"
  if(ticket){
    const result=await fetch("/session",{method:"POST",credentials:"omit",redirect:"error",
      headers:{"X-Knox-Launch":ticket}})
    if(result.ok){
      access=await result.json()
      sessionStorage.setItem(storageKey,JSON.stringify(access))
    }
  }
  if(!access)access=JSON.parse(sessionStorage.getItem(storageKey)||"null")
  if(!access)throw Error("Open KnoxDraft from its launcher. Launch links work once.")
  const {legacy,source,retry}=await api("connected",{})
  addEventListener("pagehide",()=>api("leaving",{},false,true).catch(()=>{}))
  const active=()=>api("active",{}).catch(()=>{})
  addEventListener("pageshow",active)
  addEventListener("focus",active)
  setInterval(active,30000)
  if(legacy){
    try{
      const migrate=await readLegacy(legacy)
      await api("preferences",{source,migrate})
    }catch{return "Could not import previous preferences. The originals are safe. Restart KnoxDraft to retry."}
  }
  return retry||""
}
