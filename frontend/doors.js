// SPDX-License-Identifier: MPL-2.0
// B42 calls almost every door "Door". These are display names for the stock
// artwork only. Leave the original tile definitions and exported IDs alone.
const singles={
  fixtures_doors_01:[
    "White panel","Brown panel","Rough plank","Red panel","Tan window","Dark window",
    "Blue push","Dark plank","Keypad glass","Brown glass","Black glass","White panes",
    "Shop glass","Gray service","Beige service","Porthole","Gold service","Patchwork"
  ],
  fixtures_doors_02:["Blue panel","Brown panes","Red push","Black push","Brown stall","White stall","Gray stall"],
  location_community_police_01:{1:"Cell bars"},
  walls_logs:{10:"Log"}
}
const trim=["White","Mahogany","Charcoal","Tan","Walnut"]
const pairs=["Shop glass","Gray metal","Gold window"]
const surrounds=["Charcoal","Ivory","Walnut","Concrete"]

// Part 1 is the western square of a north opening or the northern square
// of a west opening. The west-facing frame artwork runs in reverse order.
export function doorTile(sheet,n){
  const frame=sheet==="fixtures_doors_frames_01"
  let style,part=0,open=false,kind="Single",hint="",mate
  let side=n%2?"N":"W"
  if(frame){
    if(n<10)style=trim[Math.floor(n/2)]
    else if(n>=24&&n<40){
      style=surrounds[Math.floor((n-24)/4)]
      side=n%4<2?"W":"N"
      part=side==="W"?2-n%2:1+n%2
      mate=n^1
    }
  }else{
    // In a run of four, the last two slots are the swing artwork. Only
    // the first two slots have a functional doorN/doorW definition.
    open=n%4>=2
    if(sheet==="fixtures_doors_02"&&n>=40&&n<64){
      style=pairs[Math.floor((n-40)/8)]
      part=n%8<4?1:2
      mate=n+(part===1?4:-4)
    }else if(sheet==="fixtures_doors_01"&&[108,116].includes(n-n%4)){
      style=n<116?"Red patio":"White patio"
      kind="Patio"
    }else{
      style=singles[sheet]?.[Math.floor(n/4)]
      if(sheet==="fixtures_doors_02"&&n>=16)kind="Short"
    }
  }
  if(!style)return null
  const direction=side==="N"?"North":"West"
  const name=style+(frame?" frame":" door")
  if(part){
    kind="Double "+part
    const toward=side==="N"?(part===1?"east":"west"):(part===1?"south":"north")
    hint="Use "+sheet+"_"+mate+" one square "+toward+"."
    if(!frame)hint+=" Use two matching double frames."
  }else if(kind==="Short")hint="Short panel for a stall. It leaves gaps in a full-height opening."
  else if(kind==="Patio")hint="Full-height patio door for a glazed wall."
  else hint=frame?"Pair with a single door on the same edge.":"Use a single frame on the same edge."
  if(open)hint="Open artwork only. Place "+sheet+"_"+(n-2)+" for a working door."
  const state=open?"Open":frame?"Frame":"Closed"
  const badge=side+" · "+(open?"Open"+(part?" "+part:""):part?"Pair "+part:kind)
  const label=name+" · "+direction+" · "+kind+(open?" · Open":"")
  return {name,style,side,part,frame,open,kind,badge,label,hint,mate,
    detail:direction+" · "+kind+" · "+state}
}

// Use edge flags before slot parity. In particular, the two halves of a
// double frame share one wall direction even though their indices differ.
export function westEdge(props,n){
  if("doorW" in props||"doorFrW" in props||"DoorWallW" in props||"windowW" in props)return true
  if("doorN" in props||"doorFrN" in props||"DoorWallN" in props||"windowN" in props)return false
  return "collideW" in props||(!("collideN" in props)&&n%2===0)
}
