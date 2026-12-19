// Générateur des modules Luau partagés et serveur (Roblox Studio / Roblox Cloud).
import { toLua } from './config.mjs';

const file = (path, source) => ({ path, source });

export function buildGameConfigModule(config, map, remotes) {
  const { Rng, ...clean } = config;
  const data = {
    ...clean,
    Remotes: remotes,
    Map: {
      Style: map.style,
      Spawn: map.spawn,
      Parts: map.parts.map((part) => ({
        Name: part.name,
        Shape: part.shape,
        Size: part.size,
        Position: part.position,
        Color: part.color,
        Material: part.material,
        Transparency: part.transparency || 0,
        CanCollide: part.canCollide !== false,
        Tag: part.tag || '',
      })),
      Zones: map.zones,
    },
  };
  const source = `--!strict
-- GameConfig — configuration complète de "${config.Game.Name}" (${config.Game.GenreLabel}).
-- Généré par ROBLOX AI GAME BUILDER. Modifier ce fichier (ou demander une amélioration à l'assistant)
-- suffit pour ajuster les mondes, améliorations, pets, boutique et map : tous les scripts le lisent.

local GameConfig = ${toLua(data)}

return GameConfig
`;
  return file('src/ReplicatedStorage/Shared/GameConfig.lua', source.replace('--!strict\n', ''));
}

export function buildNetModule(remotes) {
  const list = remotes.map((name) => `"${name}"`).join(', ');
  return file('src/ReplicatedStorage/Shared/Net.lua', `-- Net — accès centralisé aux RemoteEvents (créés côté serveur, attendus côté client).
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local Net = {}
Net.names = { ${list} }
Net.isServer = RunService:IsServer()

local folder = nil

local function remotesFolder()
    if folder and folder.Parent then
        return folder
    end
    local existing = ReplicatedStorage:FindFirstChild("Remotes")
    if not existing and RunService:IsServer() then
        existing = Instance.new("Folder")
        existing.Name = "Remotes"
        existing.Parent = ReplicatedStorage
    end
    if not existing and not RunService:IsServer() then
        existing = ReplicatedStorage:WaitForChild("Remotes", 20)
    end
    folder = existing
    return folder
end

function Net.get(name)
    local container = remotesFolder()
    if not container then
        return nil
    end
    local remote = container:FindFirstChild(name)
    if remote then
        return remote
    end
    if RunService:IsServer() then
        remote = Instance.new("RemoteEvent")
        remote.Name = name
        remote.Parent = container
        return remote
    end
    return container:WaitForChild(name, 20)
end

function Net.on(name, handler)
    local remote = Net.get(name)
    if not remote then
        return nil
    end
    return remote.OnServerEvent:Connect(function(player, ...)
        handler(player, ...)
    end)
end

function Net.fire(name, ...)
    local remote = Net.get(name)
    if remote then
        remote:FireServer(...)
    end
end

function Net.notify(player, message)
    local remote = Net.get("Notify")
    if remote then
        remote:FireClient(player, message)
    end
end

return Net
`);
}

export function sharedModules() {
  return [
    file('src/ReplicatedStorage/Shared/Util.lua', `-- Util — utilitaires partagés serveur/client (formatage, couleurs, tweens, validation).
local TweenService = game:GetService("TweenService")
local HttpService = game:GetService("HttpService")

local Util = {}

local SUFFIXES = { "K", "M", "B", "T", "Qa", "Qi", "Sx", "Sp", "Oc", "No", "Dc" }

function Util.formatNumber(value)
    local number = tonumber(value) or 0
    local sign = ""
    if number < 0 then
        sign = "-"
        number = -number
    end
    if number < 1000 then
        if number % 1 == 0 then
            return sign .. tostring(math.floor(number))
        end
        return sign .. string.format("%.1f", number)
    end
    local index = 0
    while number >= 1000 and index < #SUFFIXES do
        number = number / 1000
        index += 1
    end
    return sign .. string.format("%.2f", number) .. SUFFIXES[index]
end

function Util.formatDuration(seconds)
    local total = math.max(0, math.floor(tonumber(seconds) or 0))
    local minutes = math.floor(total / 60)
    local rest = total % 60
    if minutes > 0 then
        return string.format("%dm %02ds", minutes, rest)
    end
    return string.format("%ds", rest)
end

function Util.deepCopy(value)
    if type(value) ~= "table" then
        return value
    end
    local copy = {}
    for key, item in pairs(value) do
        copy[key] = Util.deepCopy(item)
    end
    return copy
end

function Util.hexToColor3(hex)
    local clean = string.gsub(tostring(hex or "#ffffff"), "#", "")
    local r = tonumber(string.sub(clean, 1, 2), 16) or 255
    local g = tonumber(string.sub(clean, 3, 4), 16) or 255
    local b = tonumber(string.sub(clean, 5, 6), 16) or 255
    return Color3.fromRGB(r, g, b)
end

function Util.tween(instance, duration, goals)
    local info = TweenInfo.new(duration or 0.25, Enum.EasingStyle.Quad, Enum.EasingDirection.Out)
    local tween = TweenService:Create(instance, info, goals)
    tween:Play()
    return tween
end

function Util.generateId()
    return HttpService:GenerateGUID(false)
end

function Util.sanitize(value, maxLength)
    if type(value) ~= "string" then
        return ""
    end
    local cleaned = string.gsub(value, "[^%w_%-]", "")
    return string.sub(cleaned, 1, maxLength or 48)
end

function Util.clampIndex(index, list)
    if #list == 0 then
        return 1
    end
    return math.clamp(index, 1, #list)
end

return Util
`),
    file('src/ReplicatedStorage/Shared/RateLimit.lua', `-- RateLimit — limite anti-spam des RemoteEvents (jetons par joueur et par action).
local Players = game:GetService("Players")

local RateLimit = {}
local buckets = {}

local function key(player, action)
    return tostring(player.UserId) .. ":" .. tostring(action)
end

function RateLimit.allow(player, action, perSecond)
    local bucket = key(player, action)
    local now = os.clock()
    local entries = buckets[bucket]
    if not entries then
        entries = {}
        buckets[bucket] = entries
    end
    local kept = {}
    for _, stamp in ipairs(entries) do
        if now - stamp < 1 then
            table.insert(kept, stamp)
        end
    end
    if #kept >= (perSecond or 10) then
        buckets[bucket] = kept
        return false
    end
    table.insert(kept, now)
    buckets[bucket] = kept
    return true
end

function RateLimit.clear(player)
    if not player then
        return
    end
    local prefix = tostring(player.UserId) .. ":"
    for bucket in pairs(buckets) do
        if string.sub(bucket, 1, #prefix) == prefix then
            buckets[bucket] = nil
        end
    end
end

Players.PlayerRemoving:Connect(function(player)
    RateLimit.clear(player)
end)

return RateLimit
`),
  ];
}

export function serverCommonModules() {
  return [
    file('src/ServerScriptService/DataService.lua', `-- DataService — sauvegarde persistante (DataStore) avec repli mémoire explicite.
-- Dans Roblox Studio, active "Studio Access to API Services" pour que la sauvegarde fonctionne.
local DataStoreService = game:GetService("DataStoreService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameConfig = require(Shared:WaitForChild("GameConfig"))

local DataService = {}
local store = nil
local storeChecked = false
local apiFailed = false
local warned = false
local cache = {}
local loaded = {}

local function dataKey(player)
    return "player_" .. tostring(player.UserId)
end

function DataService.newData()
    return {
        Version = 1,
        Currency = GameConfig.Game.StartingCurrency or 0,
        Rebirths = 0,
        MaxWorld = 1,
        BaseLevel = 0,
        Upgrades = {},
        Pets = {},
        Boosts = {},
        Walls = {},
        Stages = {},
        Stats = { Clicks = 0, Earned = 0, PlayTime = 0, WallsBroken = 0 },
    }
end

local function mergeMissing(target, template)
    for key, value in pairs(template) do
        if target[key] == nil then
            if type(value) == "table" then
                target[key] = UtilCopy(value)
            else
                target[key] = value
            end
        elseif type(value) == "table" and type(target[key]) == "table" then
            mergeMissing(target[key], value)
        end
    end
end

function UtilCopy(value)
    if type(value) ~= "table" then
        return value
    end
    local copy = {}
    for key, item in pairs(value) do
        copy[key] = UtilCopy(item)
    end
    return copy
end

local function connectStore()
    if storeChecked then
        return store
    end
    storeChecked = true
    local ok, result = pcall(function()
        return DataStoreService:GetDataStore(GameConfig.Game.DataStoreName)
    end)
    if ok then
        store = result
    end
    return store
end

function DataService.isPersistent()
    return store ~= nil and not apiFailed
end

function DataService.load(player)
    local template = DataService.newData()
    local data = template
    local dataStore = connectStore()
    if dataStore and not apiFailed then
        local attempts = 0
        while attempts < 3 do
            attempts += 1
            local ok, result = pcall(function()
                return dataStore:GetAsync(dataKey(player))
            end)
            if ok then
                if type(result) == "table" then
                    mergeMissing(result, template)
                    data = result
                end
                break
            end
            if not warned then
                warned = true
                warn("[DataService] Lecture DataStore impossible : " .. tostring(result))
                warn("[DataService] Mode mémoire activé pour cette session (aucune sauvegarde persistante). Activez Studio Access to API Services en Studio, ou vérifiez l'accès DataStore en production.")
            end
            if attempts >= 3 then
                apiFailed = true
            end
            task.wait(attempts * 0.4)
        end
    end
    cache[player.UserId] = data
    loaded[player.UserId] = true
    return data
end

function DataService.isLoaded(player)
    return player ~= nil and loaded[player.UserId] == true
end

function DataService.get(player)
    if not player then
        return nil
    end
    return cache[player.UserId]
end

function DataService.save(player)
    local data = DataService.get(player)
    if not data then
        return false
    end
    local dataStore = connectStore()
    if not dataStore or apiFailed then
        return false
    end
    local ok, err = pcall(function()
        dataStore:SetAsync(dataKey(player), data)
    end)
    if not ok then
        warn("[DataService] Sauvegarde impossible pour " .. player.Name .. " : " .. tostring(err))
    end
    return ok
end

function DataService.release(player)
    if not player then
        return
    end
    DataService.save(player)
    cache[player.UserId] = nil
    loaded[player.UserId] = nil
end

function DataService.saveAll()
    local count = 0
    for _, player in ipairs(Players:GetPlayers()) do
        if DataService.save(player) then
            count += 1
        end
    end
    return count
end

function DataService.init()
    local interval = GameConfig.Game.SaveInterval or 60
    task.spawn(function()
        while true do
            task.wait(interval)
            DataService.saveAll()
        end
    end)
    Players.PlayerRemoving:Connect(function(player)
        DataService.release(player)
    end)
    game:BindToClose(function()
        DataService.saveAll()
        task.wait(1)
    end)
end

return DataService
`),
    file('src/ServerScriptService/EconomyService.lua', `-- EconomyService — calculs d'économie : clics, revenu passif, pets, boosts, améliorations, rebirth.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameConfig = require(Shared:WaitForChild("GameConfig"))

local EconomyService = {}

function EconomyService.findUpgrade(id)
    for _, upgrade in ipairs(GameConfig.Upgrades) do
        if upgrade.Id == id then
            return upgrade
        end
    end
    return nil
end

function EconomyService.findPet(id)
    for _, pet in ipairs(GameConfig.Pets) do
        if pet.Id == id then
            return pet
        end
    end
    return nil
end

function EconomyService.findShopItem(id)
    for _, item in ipairs(GameConfig.Shop) do
        if item.Id == id then
            return item
        end
    end
    return nil
end

function EconomyService.findWorldIndex(id)
    for index, world in ipairs(GameConfig.Worlds) do
        if world.Id == id then
            return index
        end
    end
    return 1
end

function EconomyService.getWorld(data)
    local index = math.clamp(data.MaxWorld or 1, 1, math.max(1, #GameConfig.Worlds))
    return GameConfig.Worlds[index] or GameConfig.Worlds[1]
end

function EconomyService.upgradeLevel(data, id)
    if not data.Upgrades then
        return 0
    end
    return data.Upgrades[id] or 0
end

function EconomyService.sumEffect(data, kind)
    local total = 0
    for _, upgrade in ipairs(GameConfig.Upgrades) do
        if upgrade.Effect and upgrade.Effect.Kind == kind then
            local level = EconomyService.upgradeLevel(data, upgrade.Id)
            if level > 0 then
                total += upgrade.Effect.Value * level
            end
        end
    end
    return total
end

function EconomyService.getRebirthMultiplier(data)
    local step = GameConfig.Rebirth.MultiplierPerRebirth or 0.25
    return 1 + (data.Rebirths or 0) * step
end

function EconomyService.getBoostMultiplier(data)
    local multiplier = 1
    local now = os.time()
    for id, expires in pairs(data.Boosts or {}) do
        if type(expires) == "number" and expires > now then
            local item = EconomyService.findShopItem(id)
            if item and item.Kind == "Boost" then
                multiplier = multiplier * (item.Value or 1)
            end
        end
    end
    return multiplier
end

function EconomyService.getGlobalMultiplier(data)
    local world = EconomyService.getWorld(data)
    local upgradeMultiplier = 1 + EconomyService.sumEffect(data, "Multiplier")
    return (world and world.Multiplier or 1) * EconomyService.getRebirthMultiplier(data) * EconomyService.getBoostMultiplier(data) * upgradeMultiplier
end

function EconomyService.getPetMultiplier(data)
    local total = 0
    for id, count in pairs(data.Pets or {}) do
        if type(count) == "number" and count > 0 then
            local pet = EconomyService.findPet(id)
            if pet then
                total += pet.Value * count
            end
        end
    end
    local power = 1 + EconomyService.sumEffect(data, "PetPower")
    return 1 + total * power
end

function EconomyService.getClickPower(data)
    local base = GameConfig.Game.ClickBasePower or 1
    return (base + EconomyService.sumEffect(data, "ClickPower")) * EconomyService.getGlobalMultiplier(data) * EconomyService.getPetMultiplier(data)
end

function EconomyService.getWallDamage(data)
    return (EconomyService.getClickPower(data) + EconomyService.sumEffect(data, "WallDamage")) * EconomyService.getGlobalMultiplier(data)
end

function EconomyService.getBaseIncome(data)
    local total = 0
    local level = data.BaseLevel or 0
    if level > 0 then
        local limit = math.min(level, #GameConfig.Bases)
        for index = 1, limit do
            total += GameConfig.Bases[index].IncomePerSecond or 0
        end
    end
    return total
end

function EconomyService.getIncomePerSecond(data)
    local flat = GameConfig.Game.BaseIncomePerSecond or 0
    local upgradeIncome = EconomyService.sumEffect(data, "Income")
    local baseIncome = flat + upgradeIncome + EconomyService.getBaseIncome(data)
    return baseIncome * EconomyService.getGlobalMultiplier(data) * EconomyService.getPetMultiplier(data)
end

function EconomyService.getRebirthRequirement(data)
    if not GameConfig.Rebirth.Enabled then
        return math.huge
    end
    local base = GameConfig.Rebirth.RequiredCurrency or 5000
    local growth = GameConfig.Rebirth.CostGrowth or 2.4
    return math.floor(base * (growth ^ (data.Rebirths or 0)))
end

function EconomyService.getUpgradeCost(upgrade, level)
    return math.floor(upgrade.BaseCost * (upgrade.CostScale ^ level))
end

function EconomyService.addCurrency(data, amount)
    local value = tonumber(amount) or 0
    if value <= 0 then
        return
    end
    data.Currency = (data.Currency or 0) + value
    data.Stats = data.Stats or {}
    data.Stats.Earned = (data.Stats.Earned or 0) + value
end

function EconomyService.spend(data, amount)
    local cost = tonumber(amount) or 0
    if (data.Currency or 0) < cost then
        return false
    end
    data.Currency = (data.Currency or 0) - cost
    return true
end

function EconomyService.buyUpgrade(data, id)
    local upgrade = EconomyService.findUpgrade(id)
    if not upgrade then
        return false, "Amélioration inconnue."
    end
    data.Upgrades = data.Upgrades or {}
    local level = data.Upgrades[id] or 0
    if level >= (upgrade.MaxLevel or 1) then
        return false, upgrade.Name .. " est déjà au niveau maximum."
    end
    local cost = EconomyService.getUpgradeCost(upgrade, level)
    if not EconomyService.spend(data, cost) then
        return false, string.format("Il faut %s %s pour %s.", tostring(cost), GameConfig.Game.CurrencyName, upgrade.Name)
    end
    data.Upgrades[id] = level + 1
    return true, string.format("%s niveau %d", upgrade.Name, level + 1)
end

function EconomyService.canRebirth(data)
    if not GameConfig.Rebirth.Enabled then
        return false
    end
    return (data.Currency or 0) >= EconomyService.getRebirthRequirement(data)
end

function EconomyService.performRebirth(data)
    if not EconomyService.canRebirth(data) then
        return false, "Pas assez de " .. GameConfig.Game.CurrencyName .. " pour renaître."
    end
    data.Rebirths = (data.Rebirths or 0) + 1
    data.Currency = GameConfig.Game.StartingCurrency or 0
    data.Upgrades = {}
    if not GameConfig.Rebirth.KeepPets then
        data.Pets = {}
    end
    if GameConfig.Rebirth.ResetWorlds then
        data.MaxWorld = 1
    end
    local multiplier = EconomyService.getRebirthMultiplier(data)
    return true, string.format("Renaissance %d ! Multiplicateur global x%.2f", data.Rebirths, multiplier)
end

return EconomyService
`),
    file('src/ServerScriptService/StateSync.lua', `-- StateSync — envoi de l'état du joueur au client (RemoteEvent "State").
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local Net = require(Shared:WaitForChild("Net"))
local GameConfig = require(Shared:WaitForChild("GameConfig"))
local DataService = require(ServerScriptService.DataService)
local EconomyService = require(ServerScriptService.EconomyService)

local StateSync = {}

function StateSync.buildPayload(data)
    local world = EconomyService.getWorld(data)
    return {
        Currency = data.Currency or 0,
        Rebirths = data.Rebirths or 0,
        MaxWorld = data.MaxWorld or 1,
        BaseLevel = data.BaseLevel or 0,
        Upgrades = data.Upgrades or {},
        Pets = data.Pets or {},
        Walls = data.Walls or {},
        Stages = data.Stages or {},
        Boosts = data.Boosts or {},
        ClickPower = EconomyService.getClickPower(data),
        IncomePerSecond = EconomyService.getIncomePerSecond(data),
        PetMultiplier = EconomyService.getPetMultiplier(data),
        RebirthRequirement = EconomyService.getRebirthRequirement(data),
        WorldMultiplier = world and world.Multiplier or 1,
        Stats = data.Stats or {},
    }
end

function StateSync.push(player, delivery)
    local data = DataService.get(player)
    if not data then
        return
    end
    local remote = Net.get("State")
    if remote then
        remote:FireClient(player, StateSync.buildPayload(data), delivery or "sync")
    end
end

function StateSync.pushAll(delivery)
    local remote = Net.get("State")
    if not remote then
        return
    end
    for _, player in ipairs(game:GetService("Players"):GetPlayers()) do
        local data = DataService.get(player)
        if data then
            remote:FireClient(player, StateSync.buildPayload(data), delivery or "sync")
        end
    end
end

return StateSync
`),
    file('src/ServerScriptService/PlayerService.lua', `-- PlayerService — arrivée des joueurs, leaderstats, revenus passifs et rafraîchissement d'état.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameConfig = require(Shared:WaitForChild("GameConfig"))
local Net = require(Shared:WaitForChild("Net"))
local RateLimit = require(Shared:WaitForChild("RateLimit"))
local DataService = require(ServerScriptService.DataService)
local EconomyService = require(ServerScriptService.EconomyService)
local StateSync = require(ServerScriptService.StateSync)

local PlayerService = {}

local function setStatValue(player, statName, value)
    local stats = player:FindFirstChild("leaderstats")
    if not stats then
        return
    end
    local stat = stats:FindFirstChild(statName)
    if stat and stat:IsA("IntValue") then
        stat.Value = math.floor(value or 0)
    end
end

function PlayerService.refreshLeaderstats(player)
    if not player or not player.Parent then
        return
    end
    local data = DataService.get(player)
    if not data then
        return
    end
    setStatValue(player, GameConfig.Game.CurrencyName, data.Currency or 0)
    setStatValue(player, "Renaissances", data.Rebirths or 0)
end

local function setupLeaderstats(player)
    local stats = Instance.new("Folder")
    stats.Name = "leaderstats"

    local currency = Instance.new("IntValue")
    currency.Name = GameConfig.Game.CurrencyName
    currency.Value = math.floor(GameConfig.Game.StartingCurrency or 0)
    currency.Parent = stats

    local rebirths = Instance.new("IntValue")
    rebirths.Name = "Renaissances"
    rebirths.Value = 0
    rebirths.Parent = stats

    stats.Parent = player
end

local function onPlayerAdded(player)
    setupLeaderstats(player)
    local data = DataService.load(player)
    PlayerService.refreshLeaderstats(player)
    StateSync.push(player, "init")
    Net.notify(player, string.format("Bienvenue dans %s ! Clique pour gagner des %s.", GameConfig.Game.Name, GameConfig.Game.CurrencyName))
    task.spawn(function()
        while player.Parent and DataService.get(player) do
            task.wait(1)
            local current = DataService.get(player)
            if current then
                current.Stats = current.Stats or {}
                current.Stats.PlayTime = (current.Stats.PlayTime or 0) + 1
            end
        end
    end)
end

function PlayerService.init()
    Players.PlayerAdded:Connect(function(player)
        task.spawn(onPlayerAdded, player)
    end)
    for _, player in ipairs(Players:GetPlayers()) do
        task.spawn(onPlayerAdded, player)
    end
    Players.PlayerRemoving:Connect(function(player)
        RateLimit.clear(player)
    end)
    Net.on("RequestState", function(player)
        if not RateLimit.allow(player, "state", 5) then
            return
        end
        StateSync.push(player, "refresh")
    end)

    task.spawn(function()
        while true do
            task.wait(1)
            for _, player in ipairs(Players:GetPlayers()) do
                local data = DataService.get(player)
                if data then
                    local income = EconomyService.getIncomePerSecond(data)
                    if income > 0 then
                        EconomyService.addCurrency(data, income)
                    end
                    PlayerService.refreshLeaderstats(player)
                end
            end
        end
    end)

    task.spawn(function()
        while true do
            task.wait(3)
            StateSync.pushAll("tick")
        end
    end)
end

return PlayerService
`),
    file('src/ServerScriptService/ShopService.lua', `-- ShopService — boutique : boosts temporaires, packs de monnaie, GamePass Roblox.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local MarketplaceService = game:GetService("MarketplaceService")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameConfig = require(Shared:WaitForChild("GameConfig"))
local Net = require(Shared:WaitForChild("Net"))
local RateLimit = require(Shared:WaitForChild("RateLimit"))
local Util = require(Shared:WaitForChild("Util"))
local DataService = require(ServerScriptService.DataService)
local EconomyService = require(ServerScriptService.EconomyService)
local StateSync = require(ServerScriptService.StateSync)
local PlayerService = require(ServerScriptService.PlayerService)

local ShopService = {}

function ShopService.buy(player, itemId)
    itemId = Util.sanitize(itemId, 48)
    local data = DataService.get(player)
    if not data then
        return
    end
    local item = EconomyService.findShopItem(itemId)
    if not item then
        return
    end
    if item.Kind == "GamePass" then
        if (item.AssetId or 0) <= 0 then
            Net.notify(player, item.Name .. " : GamePass non configuré. Ajoute son AssetId réel dans Shared/GameConfig (Shop).")
            return
        end
        local ok, owns = pcall(function()
            return MarketplaceService:UserOwnsGamePassAsync(player.UserId, item.AssetId)
        end)
        if not ok or not owns then
            Net.notify(player, "Achète le GamePass « " .. item.Name .. " » dans la boutique Roblox pour l'activer.")
            return
        end
        data.Boosts[item.Id] = os.time() + (item.Duration or 3600)
    elseif item.Kind == "Boost" then
        if not EconomyService.spend(data, item.Cost or 0) then
            Net.notify(player, "Fonds insuffisants pour " .. item.Name .. ".")
            return
        end
        data.Boosts[item.Id] = os.time() + (item.Duration or 300)
        Net.notify(player, "Boost activé : " .. item.Name)
    else
        if not EconomyService.spend(data, item.Cost or 0) then
            Net.notify(player, "Fonds insuffisants pour " .. item.Name .. ".")
            return
        end
        EconomyService.addCurrency(data, item.Value or 0)
        Net.notify(player, "Acheté : " .. item.Name)
    end
    PlayerService.refreshLeaderstats(player)
    StateSync.push(player, "shop")
end

function ShopService.init()
    Net.on("BuyShopItem", function(player, itemId)
        if not RateLimit.allow(player, "shop", 5) then
            return
        end
        ShopService.buy(player, itemId)
    end)
end

return ShopService
`),
    file('src/ServerScriptService/RebirthService.lua', `-- RebirthService — renaissance : réinitialisation contre un multiplicateur permanent.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local Net = require(Shared:WaitForChild("Net"))
local RateLimit = require(Shared:WaitForChild("RateLimit"))
local DataService = require(ServerScriptService.DataService)
local EconomyService = require(ServerScriptService.EconomyService)
local StateSync = require(ServerScriptService.StateSync)
local PlayerService = require(ServerScriptService.PlayerService)

local RebirthService = {}

function RebirthService.request(player)
    local data = DataService.get(player)
    if not data then
        return
    end
    local ok, message = EconomyService.performRebirth(data)
    Net.notify(player, message)
    if ok then
        PlayerService.refreshLeaderstats(player)
        StateSync.push(player, "rebirth")
    end
end

function RebirthService.init()
    if not ReplicatedStorage:WaitForChild("Shared"):WaitForChild("GameConfig").Rebirth.Enabled then
        return
    end
    Net.on("Rebirth", function(player)
        if not RateLimit.allow(player, "rebirth", 1) then
            return
        end
        RebirthService.request(player)
    end)
end

return RebirthService
`),
    file('src/ServerScriptService/WorldService.lua', `-- WorldService — déblocage et téléportation entre les mondes.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameConfig = require(Shared:WaitForChild("GameConfig"))
local Net = require(Shared:WaitForChild("Net"))
local RateLimit = require(Shared:WaitForChild("RateLimit"))
local Util = require(Shared:WaitForChild("Util"))
local DataService = require(ServerScriptService.DataService)
local EconomyService = require(ServerScriptService.EconomyService)
local StateSync = require(ServerScriptService.StateSync)
local PlayerService = require(ServerScriptService.PlayerService)

local WorldService = {}

function WorldService.worldPosition(index)
    local world = GameConfig.Worlds[Util.clampIndex(index, GameConfig.Worlds)]
    local x = (world and world.PlatformX) or 0
    return Vector3.new(x, 12, 0)
end

function WorldService.teleport(player, index)
    local data = DataService.get(player)
    if not data then
        return false, "Données indisponibles."
    end
    local targetIndex = math.clamp(math.floor(tonumber(index) or 1), 1, #GameConfig.Worlds)
    local world = GameConfig.Worlds[targetIndex]
    if not world then
        return false, "Monde inexistant."
    end
    local unlocked = data.MaxWorld or 1
    if targetIndex > unlocked then
        if targetIndex > unlocked + 1 then
            return false, "Débloque d'abord les mondes précédents."
        end
        if not EconomyService.spend(data, world.Cost or 0) then
            return false, string.format("Il faut %s %s pour débloquer %s.", Util.formatNumber(world.Cost), GameConfig.Game.CurrencyName, world.Name)
        end
        data.MaxWorld = targetIndex
    end
    local character = player.Character
    if character then
        local root = character:FindFirstChild("HumanoidRootPart")
        if root and root:IsA("BasePart") then
            root.CFrame = CFrame.new(WorldService.worldPosition(targetIndex) + Vector3.new(0, 4, 0))
        end
    end
    PlayerService.refreshLeaderstats(player)
    StateSync.push(player, "world")
    return true, "Direction : " .. world.Name
end

function WorldService.init()
    Net.on("SetWorld", function(player, index)
        if not RateLimit.allow(player, "world", 3) then
            return
        end
        local _, message = WorldService.teleport(player, index)
        Net.notify(player, message)
    end)
end

return WorldService
`),
    file('src/ServerScriptService/MapBuilder.lua', `-- MapBuilder — construit la map procédurale de la maquette (si la place importée n'a pas déjà RBG_Map).
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameConfig = require(Shared:WaitForChild("GameConfig"))
local Util = require(Shared:WaitForChild("Util"))

local MapBuilder = {}

local function buildPart(info, parent)
    local part = Instance.new("Part")
    part.Name = info.Name or "Part"
    part.Anchored = true
    if info.Shape == "ball" then
        part.Shape = Enum.PartType.Ball
    elseif info.Shape == "cylinder" then
        part.Shape = Enum.PartType.Cylinder
    end
    part.Size = Vector3.new(info.Size[1], info.Size[2], info.Size[3])
    part.Position = Vector3.new(info.Position[1], info.Position[2], info.Position[3])
    part.Color = Util.hexToColor3(info.Color)
    local materialOk, material = pcall(function()
        return Enum.Material[info.Material]
    end)
    if materialOk and material then
        part.Material = material
    end
    part.Transparency = info.Transparency or 0
    part.CanCollide = info.CanCollide ~= false
    part.TopSurface = Enum.SurfaceType.Smooth
    part.BottomSurface = Enum.SurfaceType.Smooth
    if info.Tag and info.Tag ~= "" then
        part:SetAttribute("RBG_Tag", info.Tag)
    end
    part.Parent = parent
    return part
end

function MapBuilder.build()
    if workspace:FindFirstChild("RBG_Map") then
        return false
    end
    local folder = Instance.new("Folder")
    folder.Name = "RBG_Map"
    for _, info in ipairs(GameConfig.Map.Parts) do
        buildPart(info, folder)
    end
    local spawnInfo = GameConfig.Map.Spawn
    if spawnInfo then
        local spawnLocation = Instance.new("SpawnLocation")
        spawnLocation.Name = "SpawnLocation"
        spawnLocation.Anchored = true
        spawnLocation.Size = Vector3.new(spawnInfo.Size[1], spawnInfo.Size[2], spawnInfo.Size[3])
        spawnLocation.Position = Vector3.new(spawnInfo.Position[1], spawnInfo.Position[2], spawnInfo.Position[3])
        spawnLocation.TopSurface = Enum.SurfaceType.Smooth
        spawnLocation.Parent = folder
    end
    local baseplate = Instance.new("Part")
    baseplate.Name = "FallbackBaseplate"
    baseplate.Anchored = true
    baseplate.Size = Vector3.new(1600, 4, 400)
    baseplate.Position = Vector3.new(math.max(0, (#GameConfig.Worlds - 1) * 100), -20, 0)
    baseplate.Color = Color3.fromRGB(18, 16, 34)
    baseplate.Material = Enum.Material.SmoothPlastic
    baseplate.Parent = folder
    folder.Parent = workspace
    return true
end

return MapBuilder
`),
  ];
}

export function buildServerMain(genreModuleName) {
  return file('src/ServerScriptService/Main.server.lua', `-- Main.server — point d'entrée serveur : construit la map, crée les remotes et démarre les services.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameConfig = require(Shared:WaitForChild("GameConfig"))
local Net = require(Shared:WaitForChild("Net"))

local MapBuilder = require(ServerScriptService.MapBuilder)
local DataService = require(ServerScriptService.DataService)
local PlayerService = require(ServerScriptService.PlayerService)
local ShopService = require(ServerScriptService.ShopService)
local RebirthService = require(ServerScriptService.RebirthService)
local WorldService = require(ServerScriptService.WorldService)
local GenreService = require(ServerScriptService.${genreModuleName})

-- 1. Map procédurale (si la place ne contient pas déjà RBG_Map)
local built = MapBuilder.build()
if built then
    print("[RBG] Map procédurale construite (" .. tostring(#GameConfig.Map.Parts) .. " pièces).")
end

-- 2. RemoteEvents déclarés dans GameConfig.Remotes
for _, name in ipairs(Net.names) do
    Net.get(name)
end

-- 3. Services
DataService.init()
PlayerService.init()
ShopService.init()
RebirthService.init()
WorldService.init()
GenreService.init()

print(string.format("[RBG] %s (%s) démarré — %d mondes, %d améliorations, %d pets, %d pièces de map.",
    GameConfig.Game.Name, GameConfig.Game.GenreLabel, #GameConfig.Worlds, #GameConfig.Upgrades, #GameConfig.Pets, #GameConfig.Map.Parts))
`);
}

export { file };
