-- SPDX-License-Identifier: MPL-2.0
-- Copied only to a disposable test profile. The runner prepends a local cfg table.
local failed = false
local entered = false
local launched = false
local frame = 0

local function log(line)
    print("ZMTEST|" .. line)
end

local function check(name, ok, actual)
    if not ok then failed = true end
    log("CHECK|" .. name .. "|" .. (ok and "PASS" or "FAIL") .. "|" .. tostring(actual))
end

local function guarded(name, body)
    local ok, err = pcall(body)
    if not ok then check(name, false, err) end
    return ok
end

local function finish()
    log("RESULT|" .. (failed and "FAIL" or "PASS"))
    getCore():quitToDesktop()
end

local function square(x, y)
    local sq = getCell():getGridSquare(x, y, cfg.z)
    assert(sq, "missing square " .. x .. "," .. y)
    return sq
end

local function inspect()
    if cfg.replayKey then
        guarded("save_identity", function()
            local data = getSpecificPlayer(0):getModData()
            if cfg.reload then
                check("reload_token", data.ZMPlaytestToken == cfg.replayKey, data.ZMPlaytestToken)
                check("reload_world", tostring(getWorld():getWorld()) == cfg.saveName, getWorld():getWorld())
                check("non_debug", not getDebug(), getDebug())
            else
                data.ZMPlaytestToken = cfg.replayKey
                check("save_token", data.ZMPlaytestToken == cfg.replayKey, data.ZMPlaytestToken)
            end
        end)
    end
    if cfg.control or cfg.heatMap then return end
    guarded("region", function()
        local registered = false
        for _, region in ipairs(SpawnRegionMgr.getSpawnRegionsAux()) do
            if region.name == cfg.map then
                local start = region.points.unemployed[1]
                registered = start.posX == cfg.x and start.posY == cfg.y and start.posZ == cfg.z
            end
        end
        check("region", registered, cfg.map)
    end)
    guarded("position", function()
        local player = getSpecificPlayer(0)
        local pos = player:getCurrentSquare()
        check("position", pos:getX() == cfg.x and pos:getY() == cfg.y and pos:getZ() == cfg.z,
              pos:getX() .. "," .. pos:getY() .. "," .. pos:getZ())
        local room = pos:getRoom()
        check("room", (cfg.designed and not room) or (room and room:getName() == cfg.room), room and room:getName())
        check("floor", pos:getFloor() ~= nil, pos:getFloor() and pos:getFloor():getSpriteName())
    end)

    guarded("marker", function()
        local sq = square(cfg.markerX, cfg.markerY)
        local names = {}
        local found = false
        local objects = sq:getObjects()
        for i = 0, objects:size() - 1 do
            local name = objects:get(i):getSpriteName()
            table.insert(names, tostring(name))
            if name == cfg.markerTile then found = true end
        end
        check("marker", found, table.concat(names, ","))
    end)

    if cfg.nativeCheck then
        if cfg.roomCheck then
            guarded("room_checks", function() roomChecks(cfg, check, square, guarded) end)
            if cfg.designed then return end
        end
        guarded("adjacent_cell", function()
            local adjacent = square(cfg.x-14, cfg.y)
            local tile = adjacent:getFloor():getSpriteName()
            local expected = cfg.group and "blends_street_01_80" or "blends_natural_01_21"
            check("adjacent_floor", tile == expected, tile)
        end)
        guarded("parking", function()
            local zone = getWorld():getMetaGrid():getVehicleZoneAt(cfg.x+12, cfg.y+1, 0)
            check("parking_zone", zone and zone:getName()=="medium", zone and zone:getName())
        end)
        guarded("upstairs", function()
            local upstairs = getCell():getGridSquare(cfg.x, cfg.y, 1)
            check("upper_floor", upstairs and upstairs:getFloor() ~= nil, tostring(upstairs))
        end)
        return
    end
    guarded("window", function()
        local sq = square(cfg.doorX-2, cfg.doorY)
        local win = sq:getWindow()
        check("window", win and instanceof(win, "IsoWindow"), win and win:getSpriteName())
    end)

    guarded("door", function()
        local door = square(cfg.doorX, cfg.doorY):getIsoDoor()
        check("door", door and instanceof(door, "IsoDoor"), door and door:getSpriteName())
        local player = getSpecificPlayer(0)
        local before = door:IsOpen()
        door:ToggleDoor(player)
        local changed = door:IsOpen() ~= before
        if changed then door:ToggleDoor(player) end
        check("door_toggle", changed and door:IsOpen() == before, changed)
    end)

    guarded("furniture", function()
        local sq = square(cfg.furnitureX, cfg.furnitureY)
        local objects = sq:getObjects()
        local found = false
        local names = {}
        for i = 0, objects:size() - 1 do
            local obj = objects:get(i)
            local name = obj:getSpriteName()
            table.insert(names, tostring(name))
            if name and (name == cfg.furnitureTile or
                         (not cfg.furnitureTile and (obj:getContainer() or string.find(name, "^furniture_")))) then
                found = true
                local container = obj:getContainer()
                assert(container, "Shelf lacks a container")
                local count = container:getItems():size()
                local item = instanceItem("Base.Pencil")
                assert(item and container:isItemAllowed(item) and container:hasRoomFor(getSpecificPlayer(0),item), "Pencil rejected")
                container:AddItem(item)
                local added = container:getItems():contains(item)
                container:Remove(item)
                check("shelf_transfer", added and not container:getItems():contains(item) and
                      container:getItems():size() == count, container:getType())
            end
        end
        check("furniture", found, table.concat(names, ","))
    end)

    guarded("vehicle", function()
        local zone = getWorld():getMetaGrid():getVehicleZoneAt(cfg.vehicleX, cfg.vehicleY, 0)
        check("vehicle", zone and zone:getName() == "medium", zone and zone:getName())
        local road = square(cfg.vehicleX, cfg.vehicleY+7):getFloor():getSpriteName()
        check("asphalt", string.find(road, "^blends_street_01_") ~= nil, road)
        local grass = square(cfg.doorX-9, cfg.doorY):getFloor():getSpriteName()
        check("grass", string.find(grass, "^blends_natural_01_") ~= nil, grass)
    end)
end

-- Inspect data actually registered by the game's map UI, then capture the
-- rendered view separately. Registration by itself cannot confirm alignment.
local function mapView()
    ISWorldMap.ShowWorldMap(0, cfg.x, cfg.y, 19)
    local map = ISWorldMap_instance
    local expected = "media/maps/" .. cfg.map .. "/worldmap.xml"
    local found = false
    local files = {}
    for i = 0, map.mapAPI:getDataCount() - 1 do
        local path = map.mapAPI:getDataFileByIndex(i)
        table.insert(files, path)
        if string.lower(path) == string.lower(expected) then found = true end
    end
    if cfg.nativeCheck then
        found = string.find(table.concat(files, ","), "Muldraugh, KY/worldmap.xml", 1, true) ~= nil
    end
    check("worldmap", found, table.concat(files, ","))
    map:setHideUnvisitedAreas(false)
    map:setIsometric(false)
end

local function screenshot(name)
    log("CAPTURE|" .. name)
    local ok, message = pcall(function() takeScreenshot(name) end)
    if not ok then log("SCREENSHOT_ERROR|" .. tostring(message)) end
end

-- Heat observations never issue zombie spawn, despawn or migration commands.
local function heatSettings()
    local player = getSpecificPlayer(0)
    player:setGodMod(true)
    player:setInvisible(true)
    local pos = player:getCurrentSquare()
    if cfg.heatMap then
        check("observer_location", pos:getZ()==0 and pos:getX()>=cfg.heatX and pos:getX()<cfg.heatX+cfg.heatW
              and pos:getY()>=cfg.heatY and pos:getY()<cfg.heatY+cfg.heatH, pos:getX()..","..pos:getY())
    end
    local vars = SandboxVars
    local removal = vars.ZombieLore.PlayerSpawnZombieRemoval
    log("HEAT_SETTINGS|zombies="..tostring(vars.Zombies).."|distribution="..tostring(vars.Distribution)
        .."|voronoi="..tostring(vars.ZombieVoronoiNoise).."|playerRemoval="..tostring(removal)
        .."|population="..tostring(vars.ZombieConfig.PopulationMultiplier)
        .."|start="..tostring(vars.ZombieConfig.PopulationStartMultiplier)
        .."|seed="..tostring(WorldGenParams.INSTANCE:getSeedString()))
    check("population_enabled", vars.Zombies == 4 and vars.Distribution == 1
          and vars.ZombieVoronoiNoise == false and removal == 4, vars.Zombies)
    local dirs = getLotDirectories()
    for i=0,dirs:size()-1 do log("LOT_DIR|"..dirs:get(i)) end
end

-- The Z tool fixture deletes a two-part living room and a remote Factory
-- polygon. Check the neighboring rooms and polygon through the same APIs.
local function zoneInspection(grid)
    local original = cfg.zoneProbe == "original"
    local function expect(label,x,y,z,name)
        local sq = getCell():getGridSquare(x,y,z)
        local meta = grid:getRoomAt(x,y,z)
        local live = sq and sq:getRoom()
        local a,b = meta and meta:getName() or nil,live and live:getName() or nil
        check(label,sq and sq:getFloor() and a == name and b == name,tostring(a).."/"..tostring(b))
    end
    expect("living_a",8973,9199,0,original and "livingroom" or nil)
    expect("living_b",8973,9202,0,original and "livingroom" or nil)
    expect("kitchen",8972,9194,0,"kitchen")
    expect("upstairs",8973,9199,1,"bathroom")
    -- B42.22.2 stores the original vertices but some polygon bounds start
    -- at INT_MAX. Match the registered shapes themselves, including on reload.
    local rows = grid:getZones()
    local function registered(name,expected)
        for i=0,rows:size()-1 do
            local zone = rows:get(i)
            if zone:getType()=="ZombiesType" and zone:getName()==name and zone:isPolygon() then
                local points = zone:getPointsToLua()
                local match = points and points:size()==#expected
                if match then
                    for j=1,#expected do
                        if tonumber(tostring(points:get(j-1)))~=expected[j] then match = false break end
                    end
                end
                if match then
                    log("ZONE|"..name.."|"..zone:getX().."|"..zone:getY().."|"..points:size())
                    return true
                end
            end
        end
        return false
    end
    local target = registered("Factory",{10729,10151,10729,10093,10689,10093,10689,10136,10697,10136,10697,10152,10729,10152})
    local neighbor = registered("PizzaWhirled",{10599,10100,10619,10100,10619,10105,10614,10105,10614,10123,10612,10125,10599,10125})
    check("polygon",target==original,tostring(target))
    check("other_polygon",neighbor,tostring(neighbor))
end

-- Inspect ordinary game registration and natural vehicle spawns. Never create cars.
local function inspectVehicles()
    local grid = getWorld():getMetaGrid()
    local mixed = cfg.vehicleProbe=="mix"
    local edited = cfg.vehicleProbe=="edited" or mixed
    local army = 0
    for _,xy in ipairs({{13428,3782},{14528,3772},{12539,4208},{12542,4221},{12580,4332},{12495,4257}}) do
        local z = grid:getVehicleZoneAt(xy[1]+1,xy[2]+1,0)
        if z and z:getName()=="army" then army=army+1 end
    end
    check("army_stalls",army==6,army)
    check("army_table_absent",VehicleZoneDistribution.army==nil,tostring(VehicleZoneDistribution.army))
    check("vehicles_enabled",SandboxVars.EnableVehicles,tostring(SandboxVars.CarSpawnRate))
    local function spot(label,x,y,expected)
        local z = grid:getVehicleZoneAt(x,y,0)
        local name = z and z:getName() or nil
        check(label,name==expected,tostring(name))
    end
    spot("adjacent_stall",8327,11789,"")
    if edited then
        spot("old_stall",8342,11803,nil)
        spot("moved_stall",8342,11806,"police")
        spot("fire_stall",8293,11823,"fire")
    else
        spot("original_stall",8342,11803,"")
    end
    local function findMeta(x,y,name)
        local list = grid:getZonesAt(x,y,0)
        for i=0,list:size()-1 do
            local z = list:get(i)
            if z:getType()=="ZombiesType" and z:getName()==name then return true end
        end
        return false
    end
    check("zombie_zone",findMeta(8285,11785,edited and "Factory" or "Bar"),"32,46")
    if not edited then return end
    if mixed then
        check("added_zombie_zone",findMeta(8311,11829,"Bar"),"new rectangle")
        local points = SpawnRegionMgr.loadSpawnPointsFile("media/maps/"..cfg.map.."/spawnpoints.lua",false)
        local doctor = points and points.doctor and points.doctor[1]
        check("doctor_spawn",doctor and doctor.posX==8312 and doctor.posY==11829 and doctor.posZ==0,
              doctor and doctor.posX)
    end
    -- The live cell exposes a Java Set. Sample loaded squares and count
    -- each distinct vehicle once even if its footprint covers multiple tiles.
    for _,row in ipairs({{11822,"Base.Van"},{11834,"Base.CarLightsPolice"}}) do
        local y,id = row[1],row[2]
        local z = grid:getVehicleZoneAt(8320,y+1,0)
        local name = z and z:getName() or ""
        local preset = VehicleZoneDistribution[name]
        check("distribution_"..y,string.sub(name,1,4)=="zmv_" and preset and preset.vehicles[id],name)
        if mixed and id=="Base.Van" and preset then
            check("mix_weights",preset.vehicles["Base.Van"].spawnChance==75 and
                  preset.vehicles["Base.StepVan"].spawnChance==25 and preset.forceSpawn==true,name)
        end
        local n,seen = 0,{}
        for x=8303,8338 do
            for cy=y,y+4 do
                local sq = getCell():getGridSquare(x,cy,0)
                local car = sq and sq:getVehicleContainer()
                if car and not seen[car] and car:getX()>=8303 and car:getX()<8339
                        and car:getY()>=y and car:getY()<y+5 then
                    seen[car] = true
                    log("CAR|"..car:getScriptName().."|"..car:getX().."|"..car:getY())
                    -- ProfessionVehicles.lua replaces CarLightsPolice on spawn
                    -- with one of Rosewood's two regional models.
                    local model = car:getScriptName()
                    local allowed = id=="Base.Van" and (model==id or mixed and model=="Base.StepVan") or id=="Base.CarLightsPolice" and
                            (model=="Base.CarLightsKST" or model=="Base.ModernCarLightsMeadeSheriff")
                    if allowed then n=n+1 else check("unexpected_vehicle_"..y,false,model) end
                end
            end
        end
        check("spawn_"..id,n>0,n)
    end
end

-- Use the same topmost recognized zone as the stock foraging display.
local function forageAt(grid,x,y)
    local zones = grid:getZonesAt(x,y,0)
    if zones then
        for i=zones:size()-1,0,-1 do
            local z=zones:get(i)
            if z and forageSystem.zoneDefs[z:getType()] then return z:getType() end
        end
    end
    return "Unknown"
end

-- Read actual objects after the map and erosion code have initialized.
-- Use identical coordinates for stock and exported maps. No object is spawned here.
local function inspectForest()
    local cell = getCell()
    local loaded,trees = 0,0
    local grid=getWorld():getMetaGrid()
    for x=cfg.heatX,cfg.heatX+cfg.heatW-1 do
        local forage = {}
        for y=cfg.heatY,cfg.heatY+cfg.heatH-1 do
            table.insert(forage,forageAt(grid,x,y))
            local sq = cell:getGridSquare(x,y,0)
            if sq and sq:getFloor() then
                loaded = loaded+1
                local names = {}
                local objects = sq:getObjects()
                for i=0,objects:size()-1 do
                    local obj = objects:get(i)
                    if obj~=sq:getFloor() then
                        local name = obj:getSpriteName() or "missing"
                        if instanceof(obj,"IsoTree") then
                            trees=trees+1
                            name="tree:"..name
                        end
                        table.insert(names,name)
                    end
                end
                if #names>0 then log("LEAF|"..x.."|"..y.."|"..table.concat(names,",")) end
            end
        end
        log("FORAGE|"..x.."|"..table.concat(forage,","))
    end
    check("forest_squares",loaded==cfg.heatW*cfg.heatH,loaded)
    log("TREES|"..trees)
    if cfg.forestProbe=="edited" then check("live_trees",trees>0,trees) end
end

local function heatInspection()
    heatSettings()
    local grid = getWorld():getMetaGrid()
    if cfg.zoneProbe then zoneInspection(grid) end
    local cx, cy = math.floor(cfg.x/256), math.floor(cfg.y/256)
    local cell = grid:getCellData(cx,cy)
    if cx==32 and cy==46 then
        local stall = grid:getVehicleZoneAt(8342,11803,0)
        local neighbor = grid:getVehicleZoneAt(8327,11789,0)
        log("PARKING|"..tostring(stall ~= nil).."|"..tostring(neighbor ~= nil))
        for px=31,32 do
            for py=45,46 do
                local c = grid:getCellData(px,py)
                log("ROSEWOOD_COUNTS|"..px.."|"..py.."|"..c:getRoomCount().."|"..c:getBuildingCount())
            end
        end
    end
    if cfg.heatNeighbor then
        local peer = grid:getChunkDataFromTile(8176,11888):getUnadjustedZombieIntensity()
        check("neighbor_heat", peer == 6, peer)
    end
    log("META_COUNTS|"..cell:getRoomCount().."|"..cell:getBuildingCount())
    BuildingRoomsEditor.getInstance():checkBuildingAndRoomIDs()
    for x=cfg.heatX,cfg.heatX+cfg.heatW-1,8 do
        for y=cfg.heatY,cfg.heatY+cfg.heatH-1,8 do
            local chunk = grid:getChunkDataFromTile(x,y)
            log("DENSITY|"..x.."|"..y.."|"..chunk:getUnadjustedZombieIntensity())
        end
    end
end

local function heatSample()
    local cell = getCell()
    local zombies = cell:getZombieList()
    local outside, inside, loaded = 0, 0, 0
    for x=cfg.heatX,cfg.heatX+cfg.heatW-1,8 do
        for y=cfg.heatY,cfg.heatY+cfg.heatH-1,8 do
            if cell:getGridSquare(x+4,y+4,0) then loaded=loaded+1 end
        end
    end
    for i=0,zombies:size()-1 do
        local z = zombies:get(i)
        local sq = z:getCurrentSquare()
        if sq and sq:getZ()==0 and z:isAlive() and sq:getX()>=cfg.heatX and sq:getX()<cfg.heatX+cfg.heatW
           and sq:getY()>=cfg.heatY and sq:getY()<cfg.heatY+cfg.heatH then
            if sq:isOutside() and not sq:getRoom() then outside=outside+1 else inside=inside+1 end
        end
    end
    log("ZEDS|"..frame.."|"..outside.."|"..inside.."|"..(outside+inside).."|"..loaded.."|"..zombies:size())
end


local function onTick()
    if not entered then return end
    frame = frame + 1
    if cfg.heatMap then
        if frame == 30 then
            inspect()
            guarded("heat_settings", heatInspection)
            if cfg.roofProbe then
                pcall(function() UIManager.getDebugConsole():setVisible(false) end)
                pcall(function() ISCharacterInfoWindow.instance:setVisible(false) end)
            end
            setGameSpeed(1)
        end
        if cfg.irvingtonProbe then
            guarded("irvington",function() irvingtonChecks(cfg,frame,check,log,screenshot) end)
        end
        if frame == 60 or frame == 120 or frame == 200 or frame == 285 then
            guarded("heat_counts", heatSample)
            if cfg.vehicleProbe and frame==200 then guarded("vehicle_probe",inspectVehicles) end
            if cfg.forestProbe and frame==200 then guarded("forest_probe",inspectForest) end
            if cfg.basementProbe and frame==200 then
                guarded("basement_probe",function() basementChecks(cfg, check, log) end)
            end
            if cfg.roofProbe and frame==200 then
                guarded("roof_probe",function() roofChecks(cfg, check) end)
            end
        elseif frame == 165 then
            screenshot("probe.png")
        elseif frame == (cfg.irvingtonProbe and 705 or 300) then
            finish()
        end
        return
    end
    if frame == 30 then
        if cfg.heatEnabled then
            guarded("heat_settings", function()
                heatSettings()
                local grid = getWorld():getMetaGrid()
                local west = grid:getChunkDataFromTile(8952,9200):getUnadjustedZombieIntensity()
                local east = grid:getChunkDataFromTile(8960,9200):getUnadjustedZombieIntensity()
                check("heat_across_seam", west == 4 and east == 0, west..","..east)
            end)
        end
        inspect()
        pcall(function() UIManager.getDebugConsole():setVisible(false) end)
        pcall(function() SurvivalGuide.instance:setVisible(false) end)
        setGameSpeed(1)
    elseif frame == 150 then
        pcall(function() getPlayerInfoPanel(0):setVisible(false) end)
    elseif frame == 395 then
        screenshot("play.png")
    elseif frame == 440 then
        UIManager.setVisibleAllUI(false)
    elseif frame == 480 then
        screenshot("probe.png")
    elseif frame == 555 then
        UIManager.setVisibleAllUI(true)
    elseif frame == 570 then
        guarded("map_view", mapView)
    elseif frame == 800 then
        screenshot("map.png")
    elseif frame == 890 then
        finish()
    end
end

Events.OnGameStart.Add(function()
    if not launched and not cfg.reload then return end
    entered = true
    log("ENTER")
    Events.OnTickEvenPaused.Add(onTick)
end)

Events.OnNewGame.Add(function(player)
    if not launched and not cfg.reload then return end
    log("NEW_GAME")
    if cfg.reload then check("reload_existing", false, "Unexpected new player") end
end)

local function start()
    local filename = "media/maps/" .. cfg.map .. "/spawnpoints.lua"
    local points = (cfg.control or cfg.heatMap) and {unemployed={{posX=cfg.x,posY=cfg.y,posZ=0}}} or
                   SpawnRegionMgr.loadSpawnPointsFile(filename, false)
    assert(points and points.unemployed and points.unemployed[1], "Missing unemployed spawn")
    local spawn = points.unemployed[1]
    if not cfg.heatMap then
        check("spawn_file", spawn.posX == cfg.x and spawn.posY == cfg.y and spawn.posZ == cfg.z,
              tostring(spawn.posX) .. "," .. tostring(spawn.posY) .. "," .. tostring(spawn.posZ))
        assert(spawn.posX == cfg.x and spawn.posY == cfg.y and spawn.posZ == cfg.z, "Spawn does not match expected coordinates")
    end
    if cfg.reload then
        assert(MainScreen.continueLatestSave and cfg.saveName, "Continue helper unavailable")
        log("RELOAD|" .. cfg.saveName)
        MainScreen.continueLatestSave("Sandbox", cfg.saveName)
        return
    end
    assert(getDebug() and DebugScenarios.instance, "Debug scenarios unavailable")
    local scenario = {
        name = "KnoxDraft isolated test",
        world = cfg.mapOrder or cfg.heatMap or (cfg.control and cfg.map or
                    (cfg.map .. (cfg.group and (";" .. cfg.id .. "_East") or "") .. ";Muldraugh, KY")),
        startLoc = {x = spawn.posX, y = spawn.posY, z = spawn.posZ},
        setSandbox = function()
            if cfg.heatMap or cfg.heatEnabled then
                WorldGenParams.INSTANCE:setSeedString(cfg.heatSeed)
                SandboxVars.Zombies = 4
                if cfg.vehicleProbe then
                    SandboxVars.EnableVehicles = true
                    SandboxVars.CarSpawnRate = 5
                end
                SandboxVars.Distribution = 1
                SandboxVars.ZombieVoronoiNoise = false
                SandboxVars.ZombieLore.PlayerSpawnZombieRemoval = 4
                SandboxVars.ZombieConfig.PopulationMultiplier = 0.65
                SandboxVars.ZombieConfig.PopulationStartMultiplier = 1.0
            else
                SandboxVars.Zombies = 6
            end
        end,
        onStart = function()
            log("SCENARIO_START")
        end
    }
    MainScreen.instance:setDefaultSandboxVars()
    getWorld():setGameMode(GameMode.SANDBOX)
    ActiveMods.getById("currentGame"):copyFrom(ActiveMods.getById("default"))
    log("START|" .. scenario.world)
    DebugScenarios.instance:launchScenario(scenario)
end

Events.OnMainMenuEnter.Add(function()
    if launched then return end
    launched = true
    log("MENU")

    if not guarded("launch", start) then finish() end
end)
log("INSTALLED")
