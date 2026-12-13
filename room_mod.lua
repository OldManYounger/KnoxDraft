-- Begin KnoxDraft runtime helper
-- SPDX-License-Identifier: MPL-2.0
-- This Source Code Form is subject to the terms of the Mozilla Public
-- License, v. 2.0. If a copy of the MPL was not distributed with this
-- file, You can obtain one at https://mozilla.org/MPL/2.0/.

-- The engine has finished registering stock rooms, but has not created live
-- squares or restored saved player construction yet. Rebuild map definitions
-- here on each load. The save's own building edits are applied afterwards.
local function roomAt(grid, r)
    local p = r.rects[1]
    if string.lower(r.name) == "emptyoutside" then
        return grid:getEmptyOutsideAt(p[1],p[2],r.z)
    end
    return grid:getRoomAt(p[1],p[2],r.z)
end

local function matches(room, spec)
    if not room or room:getName() ~= spec.name or room:getZ() ~= spec.z then return false end
    local rects = room:getRects()
    if rects:size() ~= #spec.rects then return false end
    for i,box in ipairs(spec.rects) do
        local q = rects:get(i-1)
        if q:getX() ~= box[1] or q:getY() ~= box[2] or q:getW() ~= box[3] or q:getH() ~= box[4] then
            return false
        end
    end
    return true
end

local function findBuilding(grid, rooms)
    local b
    for _,spec in ipairs(rooms) do
        local room = roomAt(grid, spec)
        if not matches(room,spec) then return nil end
        if b and b ~= room:getBuilding() then return nil end
        b = room:getBuilding()
    end
    if b and b:getRooms():size()+b:getEmptyOutside():size() == #rooms then return b end
end

local function preflight(grid)
    local remove, cells = {}, {}
    for _,change in ipairs(changes) do
        local p = (change.before[1] or change.after[1]).rects[1]
        local x,y = math.floor(p[1]/256),math.floor(p[2]/256)
        local cell = grid:getCellData(x,y)
        assert(cell, "Missing cell at "..x..","..y)
        cells[x..","..y] = cell
        if #change.before > 0 then
            local b = findBuilding(grid,change.before)
            assert(b and not b:isUserDefined(), "Original building changed at "..p[1]..","..p[2])
            remove[b] = true
        end
    end
    local found = ArrayList.new()
    for _,change in ipairs(changes) do
        for _,r in ipairs(change.after) do
            for _,box in ipairs(r.rects) do
                found:clear()
                grid:getRoomsIntersecting(box[1],box[2],box[3],box[4],true,found)
                for i=0,found:size()-1 do
                    local old = found:get(i)
                    assert(old:getZ() ~= r.z or remove[old:getBuilding()],
                           "Room conflict at "..box[1]..","..box[2])
                end
            end
        end
    end
    return remove, cells
end

local function detach(cell,b)
    cell:removeRooms(b:getRooms())
    cell:removeRooms(b:getEmptyOutside())
end

local function restore(cell,b)
    local x,y = cell:getX()*256,cell:getY()*256
    cell:addRooms(b:getRooms(),x,y)
    cell:addRooms(b:getEmptyOutside(),x,y)
end

-- Consolidation visits both headers and can index the very same instance
-- twice, even if only one of those headers contains rooms. Remove extra
-- references by object identity. Never equate buildings by numerical ID.
local function deduplicate(grid, cells)
    local all, found = grid:getBuildings(), ArrayList.new()
    for _,cell in pairs(cells) do
        local x,y = cell:getX()*256,cell:getY()*256
        found:clear()
        grid:getBuildingsIntersecting(x,y,256,256,true,found)
        for i=0,found:size()-1 do
            local b = found:get(i)
            if b:getX() >= x and b:getX() < x+256 and b:getY() >= y and b:getY() < y+256 then
                while all:indexOf(b) ~= all:lastIndexOf(b) do
                    detach(cell,b)
                    all:remove(b)
                end
            end
        end
    end
end

-- The native editor selects a 32-square neighborhood. Exclude unrelated
-- neighbors from just that spatial query, then immediately put them back.
-- Their actual objects, room lists and building metadata stay intact.
local function removeBatch(grid, editor, target, remove)
    local cx,cy = math.floor(target:getX()/256), math.floor(target:getY()/256)
    local x = math.max(16+cx*256,math.min(target:getX(),240+cx*256))
    local y = math.max(16+cy*256,math.min(target:getY(),240+cy*256))
    local cell = grid:getCellData(cx,cy)
    local found, excluded, selected = ArrayList.new(), {}, {}
    grid:getBuildingsIntersecting(x-16,y-16,32,32,found)
    for i=0,found:size()-1 do
        local b = found:get(i)
        if remove[b] then
            table.insert(selected,b)
        else
            table.insert(excluded,b)
            detach(cell,b)
        end
    end
    local ok,message = pcall(function() editor:init(x,y) end)
    for _,b in ipairs(excluded) do restore(cell,b) end
    assert(ok,message)
    assert(#selected > 0 and editor:getBuildingCount()==#selected, "Building selection changed")
    for i=editor:getBuildingCount()-1,0,-1 do
        editor:removeBuilding(editor:getBuildingByIndex(i))
    end
    editor:applyChanges(true)
    for _,b in ipairs(selected) do remove[b]=nil end
    BuildingRoomsEditor.Reset()
end

local function apply()
    local grid = getWorld():getMetaGrid()
    local remove,cells = preflight(grid)
    local editor = BuildingRoomsEditor.getInstance()
    deduplicate(grid,cells)
    BuildingRoomsEditor.Reset()
    for _,change in ipairs(changes) do
        if #change.before > 0 then
            local b = findBuilding(grid,change.before)
            if b and remove[b] then removeBatch(grid,editor,b,remove) end
        end
    end
    for _ in pairs(remove) do error("Original buildings still registered") end
    for _,change in ipairs(changes) do
        if #change.after > 0 then
            local b = editor:createBuilding()
            for _,r in ipairs(change.after) do
                local room = b:createRoom(r.z)
                room:setName(r.name)
                for _,box in ipairs(r.rects) do room:addRectangle(box[1],box[2],box[3],box[4]) end
            end
        end
    end
    assert(editor:isValid(), "Invalid building layout")
    editor:applyChanges(true)
    BuildingRoomsEditor.Reset()
    for _,change in ipairs(changes) do
        if #change.after > 0 then
            local b = findBuilding(grid,change.after)
            assert(b, "Could not verify edited building")
            -- The definitions belong to the mod. Avoid an extra copy in player_buildings.bin.
            b:setUserDefined(false)
            for _,r in ipairs(change.after) do
                if r.objects then
                    local room = roomAt(grid,r)
                    for _,obj in ipairs(r.objects) do
                        room:getObjects():add(MetaObject.new(obj[1],obj[2],obj[3],room))
                    end
                end
            end
        end
    end
    editor:checkBuildingAndRoomIDs()
    print("ZMROOM | "..mapName.." | verified "..#changes.." building updates")
end

Events.OnLoadMapZones.Add(function()
    if not getLotDirectories():contains(mapName) then return end
    local ok,message = pcall(apply)
    if not ok then
        BuildingRoomsEditor.Reset()
        print("ZMROOM | "..mapName.." | FAILED | "..tostring(message))
    end
end)
-- End KnoxDraft runtime helper
