-- SPDX-License-Identifier: MPL-2.0
-- Observe loaded squares only. No basement, stairs or items are spawned by this code.
local function basementChecks(cfg, check, log)
    local grid = getWorld():getMetaGrid()
    local x0,y0 = math.floor(cfg.x/256)*256,math.floor(cfg.y/256)*256
    local function tile(x,y,z)
        return getCell():getGridSquare(x0+x,y0+y,z)
    end
    local function floor(sq)
        return sq and sq:getFloor() and sq:getFloor():getSpriteName()
    end
    local function room(label,x,y,z,expected)
        local sq = tile(x,y,z)
        local live = sq and sq:getRoom()
        local r = grid:getRoomAt(x0+x,y0+y,z)
        check(label,r and live and r:getName()==expected and live:getName()==expected and floor(sq),
              tostring(r and r:getName()).."/"..tostring(live and live:getName()).."/"..tostring(floor(sq)))
    end
    local function flight(label,x,y,z,north)
        local stairs,gaps=0,0
        for i=0,2 do
            local u,v=x+(north and 0 or i),y+(north and i or 0)
            local below,above=tile(u,v,z),tile(u,v,z+1)
            if below and below:HasStairs() then stairs=stairs+1 end
            if not floor(above) then gaps=gaps+1 end
            log("STEP|"..label.."|"..i.."|"..tostring(floor(below)).."|"..tostring(floor(above)))
        end
        local landing=tile(x-(north and 0 or 1),y-(north and 1 or 0),z+1)
        check(label.."_stairs",stairs==3,stairs)
        check(label.."_open",gaps==3,gaps)
        check(label.."_landing",floor(landing)~=nil,floor(landing))
    end
    room("house",57,121,0,"livingroom")
    room("cellar",57,121,-1,"storage")
    room("lower_cellar",57,121,-2,"storage")
    flight("ground",60,118,-1,true)
    flight("lower",55,118,-2,true)
    flight("procedural",91,118,-1,true)
    local generated = grid:getRoomAt(x0+91,y0+118,-1)
    check("procedural_room", generated~=nil,generated and generated:getName())
    if cfg.id=="KD_Retrofit" then
        room("original_livingroom",79,124,0,"livingroom")
        room("added_below",79,124,-1,"storage")
        flight("retrofit",80,123,-1,true)
        local prior = tile(73,119,-1)
        check("no_conflicting_stairs",not prior or not prior:HasStairs(),floor(prior))
    elseif x0==7936 then
        flight("inherited",73,119,-1,false)
    end
    check("refilled",floor(tile(57,119,0))=="floors_interior_tilesandwood_01_45",floor(tile(57,119,0)))
    check("manual_opening",not floor(tile(57,120,0)),floor(tile(57,120,0)))
    BuildingRoomsEditor.getInstance():checkBuildingAndRoomIDs()
end
