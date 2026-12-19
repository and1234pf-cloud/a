// Générateur du module serveur GenreService : logique de gameplay propre au genre du jeu
// (clicker : murs à casser ; survival : vagues/tsunamis ; simulator : pets ; tycoon : bases ; obby : étages),
// plus les remotes partagés (clic, améliorations, pets, bases, revenus passifs).

const file = (path, source) => ({ path, source });

const HEADER = `-- GenreService — gameplay de "GAME_NAME" (GAME_GENRE).
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local TweenService = game:GetService("TweenService")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameConfig = require(Shared:WaitForChild("GameConfig"))
local Net = require(Shared:WaitForChild("Net"))
local RateLimit = require(Shared:WaitForChild("RateLimit"))
local Util = require(Shared:WaitForChild("Util"))
local DataService = require(ServerScriptService.DataService)
local EconomyService = require(ServerScriptService.EconomyService)
local StateSync = require(ServerScriptService.StateSync)
local PlayerService = require(ServerScriptService.PlayerService)

local GenreService = {}

local function mapFolder()
    return workspace:FindFirstChild("RBG_Map")
end

local function findMapPart(name)
    local folder = mapFolder()
    if not folder then
        return nil
    end
    local direct = folder:FindFirstChild(name)
    if direct and direct:IsA("BasePart") then
        return direct
    end
    for _, desc in ipairs(folder:GetDescendants()) do
        if desc:IsA("BasePart") and desc.Name == name then
            return desc
        end
    end
    return nil
end

local function pushAfter(player)
    PlayerService.refreshLeaderstats(player)
    StateSync.push(player, "genre")
end
`;

function clickerBlock() {
  return `
-- ---------------------------------------------------------------------------
-- CLICKER : chaque clic inflige des dégâts au mur suivant et le casse.
-- ---------------------------------------------------------------------------
local function currentWallIndex(data)
    data.Walls = data.Walls or {}
    for index, wall in ipairs(GameConfig.Walls) do
        local health = data.Walls[wall.Id]
        if health == nil or health > 0 then
            data.Walls[wall.Id] = health or wall.Health
            return index
        end
    end
    return nil
end

local function paintWall(wall, ratio)
    local part = findMapPart(wall.PartName)
    if not part then
        return
    end
    if ratio <= 0 then
        part.Transparency = 1
        part.CanCollide = false
    else
        part.Transparency = math.clamp((1 - ratio) * 0.5, 0, 0.5)
        part.CanCollide = true
        local size = part.Size
        part.Size = Vector3.new(size.X, math.max(0.6, size.Y * 1), size.Z)
    end
end

local function applyWallDamage(player, data, damage)
    local index = currentWallIndex(data)
    if not index then
        Net.notify(player, "Tous les murs sont brisés ! Utilise la renaissance pour relancer la progression.")
        return
    end
    local wall = GameConfig.Walls[index]
    local remaining = math.max(0, (data.Walls[wall.Id] or wall.Health) - damage)
    data.Walls[wall.Id] = remaining
    paintWall(wall, remaining / wall.Health)
    if remaining <= 0 then
        EconomyService.addCurrency(data, wall.Reward)
        data.Stats.WallsBroken = (data.Stats.WallsBroken or 0) + 1
        Net.notify(player, string.format("%s brisé ! +%s %s", wall.Name, Util.formatNumber(wall.Reward), GameConfig.Game.CurrencyName))
        local nextIndex = currentWallIndex(data)
        if nextIndex then
            paintWall(GameConfig.Walls[nextIndex], 1)
        end
    end
    pushAfter(player)
end

function GenreService.onClick(player)
    local data = DataService.get(player)
    if not data then
        return
    end
    local gain = EconomyService.getClickPower(data)
    EconomyService.addCurrency(data, gain)
    data.Stats.Clicks = (data.Stats.Clicks or 0) + 1
    applyWallDamage(player, data, EconomyService.getWallDamage(data))
end
`;
}

function survivalBlock() {
  return `
-- ---------------------------------------------------------------------------
-- SURVIVAL : vagues de tsunamis qui balaient la map, les joueurs à l'abri gagnent la récompense.
-- ---------------------------------------------------------------------------
local activeWave = nil

local function isSheltered(character, waveZ)
    for _, desc in ipairs(character:GetDescendants()) do
        if desc:IsA("BasePart") then
            local rel = desc.Position.Z - waveZ
            if math.abs(rel) < 6 and desc.Position.Y > 6 then
                return true
            end
        end
    end
    return false
end

local function spawnWave(waveInfo)
    local world = GameConfig.Worlds[1]
    local cx = (world and world.PlatformX) or 0
    local part = Instance.new("Part")
    part.Name = "RBG_Wave_" .. tostring(waveInfo.Index)
    part.Anchored = true
    part.CanCollide = false
    part.Material = Enum.Material.Neon
    part.Color = Color3.fromRGB(56, 189, 248)
    part.Transparency = 0.25
    part.Size = Vector3.new(waveInfo.Width, waveInfo.Height, waveInfo.Depth)
    part.Position = Vector3.new(cx, waveInfo.Height / 2, 110)
    part.Parent = workspace

    local hit = {}
    local connection = part.Touched:Connect(function(hitPart)
        local character = hitPart:FindFirstAncestorOfClass("Model")
        local player = character and character:FindFirstChild("Humanoid") and game:GetService("Players"):GetPlayerFromCharacter(character)
        if player and not hit[player] then
            hit[player] = true
            local humanoid = character:FindFirstChild("Humanoid")
            if humanoid then
                humanoid:TakeDamage(waveInfo.Damage)
            end
            Net.notify(player, string.format("%s t'a touché ! Reste derrière l'abri.", waveInfo.Name))
        end
    end)

    local tween = TweenService:Create(part, TweenInfo.new(waveInfo.Duration, Enum.EasingStyle.Linear), {
        Position = Vector3.new(cx, waveInfo.Height / 2, -110),
    })
    tween:Play()
    activeWave = { part = part, tween = tween, info = waveInfo, connection = connection }
    Net.notifyAll = nil
end

local function resolveWave(waveInfo, part, connection)
    if connection then
        connection:Disconnect()
    end
    if part then
        part:Destroy()
    end
    activeWave = nil
    for _, player in ipairs(game:GetService("Players"):GetPlayers()) do
        local data = DataService.get(player)
        if data then
            EconomyService.addCurrency(data, waveInfo.Reward * EconomyService.getGlobalMultiplier(data))
            data.Stats.Earned = data.Stats.Earned or 0
            Net.notify(player, string.format("%s terminée : +%s %s", waveInfo.Name, Util.formatNumber(waveInfo.Reward), GameConfig.Game.CurrencyName))
            pushAfter(player)
        end
    end
end

function GenreService.onClick(player)
    local data = DataService.get(player)
    if not data then
        return
    end
    EconomyService.addCurrency(data, EconomyService.getClickPower(data))
    data.Stats.Clicks = (data.Stats.Clicks or 0) + 1
    pushAfter(player)
end

function GenreService.startLoop()
    task.spawn(function()
        local index = 1
        while true do
            local waveInfo = GameConfig.Waves[index]
            if not waveInfo then
                index = 1
                waveInfo = GameConfig.Waves[index]
            end
            if waveInfo then
                task.wait(2)
                spawnWave(waveInfo)
                task.wait(waveInfo.Duration + 0.5)
                if activeWave and activeWave.info == waveInfo then
                    resolveWave(activeWave.info, activeWave.part, activeWave.connection)
                end
                task.wait(2)
                index += 1
            else
                task.wait(1)
            end
        end
    end)
end
`;
}

function simulatorBlock() {
  return `
-- ---------------------------------------------------------------------------
-- SIMULATOR : pets achetables qui multiplient les gains, revenus passifs.
-- ---------------------------------------------------------------------------
function GenreService.onClick(player)
    local data = DataService.get(player)
    if not data then
        return
    end
    EconomyService.addCurrency(data, EconomyService.getClickPower(data))
    data.Stats.Clicks = (data.Stats.Clicks or 0) + 1
    pushAfter(player)
end

local function petVisual(player, pet)
    local character = player.Character
    if not character then
        return
    end
    local root = character:FindFirstChild("HumanoidRootPart")
    if not root then
        return
    end
    local existing = character:FindFirstChild("RBG_Pet")
    if existing then
        existing:Destroy()
    end
    local part = Instance.new("Part")
    part.Name = "RBG_Pet"
    part.Size = Vector3.new(2, 2, 2)
    part.Shape = Enum.PartType.Ball
    part.Material = Enum.Material.Neon
    part.Color = Util.hexToColor3(pet.Color)
    part.CanCollide = false
    part.Anchored = false
    part.Massless = true
    part.Parent = character
    local weld = Instance.new("WeldConstraint")
    weld.Part0 = root
    weld.Part1 = part
    weld.Parent = part
    part.CFrame = root.CFrame * CFrame.new(0, 4, 0)
    part:SetAttribute("RBG_PetId", pet.Id)
end

function GenreService.onBuyPet(player, petId)
    local data = DataService.get(player)
    if not data then
        return
    end
    local pet = EconomyService.findPet(petId)
    if not pet then
        return
    end
    data.Pets = data.Pets or {}
    if not EconomyService.spend(data, pet.Cost or 0) then
        Net.notify(player, string.format("Il faut %s %s pour %s.", Util.formatNumber(pet.Cost), GameConfig.Game.CurrencyName, pet.Name))
        return
    end
    data.Pets[pet.Id] = (data.Pets[pet.Id] or 0) + 1
    petVisual(player, pet)
    Net.notify(player, string.format("%s (%s) obtenu ! Multiplicateur de gains x%.2f", pet.Name, pet.Rarity, EconomyService.getPetMultiplier(data)))
    pushAfter(player)
end
`;
}

function tycoonBlock() {
  return `
-- ---------------------------------------------------------------------------
-- TYCOON : bases achetables qui génèrent des revenus, collecte manuelle des caisses.
-- ---------------------------------------------------------------------------
function GenreService.onClick(player)
    local data = DataService.get(player)
    if not data then
        return
    end
    EconomyService.addCurrency(data, EconomyService.getClickPower(data))
    data.Stats.Clicks = (data.Stats.Clicks or 0) + 1
    pushAfter(player)
end

local function paintBase(base, owned)
    local part = findMapPart(base.PartName)
    if part then
        part.Transparency = owned and 0 or 0.55
        part.Color = owned and Util.hexToColor3(base.Color) or Color3.fromRGB(90, 90, 110)
    end
end

function GenreService.onBuyBase(player, baseId)
    local data = DataService.get(player)
    if not data then
        return
    end
    local nextIndex = (data.BaseLevel or 0) + 1
    local base = GameConfig.Bases[nextIndex]
    if not base then
        Net.notify(player, "Toutes les bases sont déjà construites !")
        return
    end
    if baseId and baseId ~= base.Id and baseId ~= tostring(nextIndex) then
        local wanted
        for index, candidate in ipairs(GameConfig.Bases) do
            if candidate.Id == baseId then
                wanted = index
                break
            end
        end
        if wanted and wanted > nextIndex then
            Net.notify(player, "Construis d'abord la base précédente.")
            return
        end
        if wanted and wanted <= (data.BaseLevel or 0) then
            Net.notify(player, base.Name .. " est déjà construite.")
            return
        end
    end
    if not EconomyService.spend(data, base.Cost or 0) then
        Net.notify(player, string.format("Il faut %s %s pour construire %s.", Util.formatNumber(base.Cost), GameConfig.Game.CurrencyName, base.Name))
        return
    end
    data.BaseLevel = nextIndex
    for index = 1, data.BaseLevel do
        paintBase(GameConfig.Bases[index], true)
    end
    Net.notify(player, string.format("%s construite ! +%s %s par seconde.", base.Name, Util.formatNumber(base.IncomePerSecond), GameConfig.Game.CurrencyName))
    pushAfter(player)
end

function GenreService.onCollectBase(player)
    local data = DataService.get(player)
    if not data then
        return
    end
    local income = EconomyService.getBaseIncome(data)
    if income <= 0 then
        Net.notify(player, "Aucune base construite : ouvre l'onglet Bases pour en construire une.")
        return
    end
    local gain = income * 10 * EconomyService.getGlobalMultiplier(data)
    EconomyService.addCurrency(data, gain)
    Net.notify(player, string.format("Caisses collectées : +%s %s", Util.formatNumber(gain), GameConfig.Game.CurrencyName))
    pushAfter(player)
end
`;
}

function obbyBlock() {
  return `
-- ---------------------------------------------------------------------------
-- OBBY : chaque étage franchi rapporte sa récompense (une seule fois par étage).
-- ---------------------------------------------------------------------------
function GenreService.onClick(player)
    local data = DataService.get(player)
    if not data then
        return
    end
    EconomyService.addCurrency(data, EconomyService.getClickPower(data))
    data.Stats.Clicks = (data.Stats.Clicks or 0) + 1
    pushAfter(player)
end

function GenreService.onStageReached(player, stageIndex)
    local data = DataService.get(player)
    if not data then
        return
    end
    local stage = GameConfig.ObbyStages[stageIndex]
    if not stage then
        return
    end
    data.Stages = data.Stages or {}
    if data.Stages[stage.Id] then
        return
    end
    data.Stages[stage.Id] = true
    EconomyService.addCurrency(data, stage.Reward)
    Net.notify(player, string.format("%s terminée ! +%s %s", stage.Name, Util.formatNumber(stage.Reward), GameConfig.Game.CurrencyName))
    pushAfter(player)
end

function GenreService.bindStages()
    task.spawn(function()
        local folder = mapFolder()
        if not folder then
            return
        end
        for _, desc in ipairs(folder:GetDescendants()) do
            if desc:IsA("BasePart") and desc:GetAttribute("RBG_Tag") == "Stage" then
                local index = tonumber(string.match(desc.Name, "Stage_(%d+)"))
                if index then
                    desc.Touched:Connect(function(hitPart)
                        local character = hitPart:FindFirstAncestorOfClass("Model")
                        local player = character and game:GetService("Players"):GetPlayerFromCharacter(character)
                        if player then
                            GenreService.onStageReached(player, index)
                        end
                    end)
                end
            end
        end
    end)
end
`;
}

function genericBlock() {
  return `
-- ---------------------------------------------------------------------------
-- Mode générique : clic + revenus passifs.
-- ---------------------------------------------------------------------------
function GenreService.onClick(player)
    local data = DataService.get(player)
    if not data then
        return
    end
    EconomyService.addCurrency(data, EconomyService.getClickPower(data))
    data.Stats.Clicks = (data.Stats.Clicks or 0) + 1
    pushAfter(player)
end
`;
}

const FOOTER = `
function GenreService.init()
    Net.on("Click", function(player)
        if not RateLimit.allow(player, "click", GameConfig.Game.MaxClicksPerSecond or 25) then
            return
        end
        GenreService.onClick(player)
    end)

    Net.on("BuyUpgrade", function(player, upgradeId)
        if not RateLimit.allow(player, "upgrade", 8) then
            return
        end
        local data = DataService.get(player)
        if not data or type(upgradeId) ~= "string" then
            return
        end
        local ok, message = EconomyService.buyUpgrade(data, Util.sanitize(upgradeId, 48))
        Net.notify(player, message)
        if ok then
            pushAfter(player)
        end
    end)

    if GameConfig.Rebirth.Enabled then
        Net.on("BuyBase", function(player, baseId)
            if not RateLimit.allow(player, "base", 4) then
                return
            end
            if GenreService.onBuyBase then
                GenreService.onBuyBase(player, baseId)
            end
        end)

        Net.on("CollectBase", function(player, baseId)
            if not RateLimit.allow(player, "collect", 2) then
                return
            end
            if GenreService.onCollectBase then
                GenreService.onCollectBase(player, baseId)
            else
                Net.notify(player, "Aucune base à collecter pour ce jeu.")
            end
        end)
    else
        Net.on("BuyBase", function(player, baseId)
            if not RateLimit.allow(player, "base", 4) then
                return
            end
            if GenreService.onBuyBase then
                GenreService.onBuyBase(player, baseId)
            end
        end)

        Net.on("CollectBase", function(player, baseId)
            if not RateLimit.allow(player, "collect", 2) then
                return
            end
            if GenreService.onCollectBase then
                GenreService.onCollectBase(player, baseId)
            else
                Net.notify(player, "Aucune base à collecter pour ce jeu.")
            end
        end)
    end

    Net.on("BuyPet", function(player, petId)
        if not RateLimit.allow(player, "pet", 4) then
            return
        end
        if GenreService.onBuyPet then
            GenreService.onBuyPet(player, Util.sanitize(petId, 48))
        else
            Net.notify(player, "Les pets ne sont pas disponibles dans ce jeu.")
        end
    end)

    -- Revenus passifs (tous les genres) : + revenus/seconde chaque seconde.
    task.spawn(function()
        local dt = 1
        while true do
            task.wait(dt)
            for _, player in ipairs(game:GetService("Players"):GetPlayers()) do
                local data = DataService.get(player)
                if data then
                    local income = EconomyService.getIncomePerSecond(data)
                    if income > 0 then
                        EconomyService.addCurrency(data, income * dt)
                    end
                    if player.Character then
                        local humanoid = player.Character:FindFirstChild("Humanoid")
                        if humanoid and humanoid.Health < humanoid.MaxHealth then
                            humanoid.Health = math.min(humanoid.MaxHealth, humanoid.Health + 4 * dt)
                        end
                    end
                end
            end
        end
    end)

    -- Synchronisation périodique de l'état (2 s).
    task.spawn(function()
        while true do
            task.wait(2)
            StateSync.pushAll("tick")
        end
    end)

    if GenreService.startLoop then
        GenreService.startLoop()
    end
    if GenreService.bindStages then
        GenreService.bindStages()
    end

    print("[RBG] GenreService prêt : " .. GameConfig.Game.GenreLabel)
end

return GenreService
`;

export function buildGenreModule(spec, config) {
  const genre = spec.genre;
  const blocks = {
    clicker: clickerBlock,
    survival: survivalBlock,
    simulator: simulatorBlock,
    tycoon: tycoonBlock,
    obby: obbyBlock,
    generic: genericBlock,
  };
  const blockFn = blocks[genre] || genericBlock;
  const header = HEADER.replace('GAME_NAME', config.Game.Name).replace('GAME_GENRE', config.Game.GenreLabel);
  const source = `${header}${blockFn()}${FOOTER}`;
  return { name: 'GenreService', file: file('src/ServerScriptService/GenreService.lua', source) };
}
