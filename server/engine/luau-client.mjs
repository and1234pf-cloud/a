// Générateur des modules Luau client (interface Roblox : HUD, boutique, mondes, pets, rebirth).
import { file } from './luau-common.mjs';

export function clientModules() {
  return [
    file('src/StarterPlayer/StarterPlayerScripts/UI/Theme.lua', `-- Theme — palette et polices de l'interface (violet / bleu, style néon sombre).
local Theme = {}

Theme.Colors = {
    Background = Color3.fromRGB(15, 12, 30),
    Panel = Color3.fromRGB(24, 20, 46),
    PanelLight = Color3.fromRGB(36, 30, 68),
    Accent = Color3.fromRGB(139, 92, 246),
    Accent2 = Color3.fromRGB(59, 130, 246),
    Text = Color3.fromRGB(240, 240, 255),
    Muted = Color3.fromRGB(160, 155, 205),
    Success = Color3.fromRGB(52, 211, 153),
    Danger = Color3.fromRGB(248, 113, 113),
    Gold = Color3.fromRGB(250, 204, 21),
}

Theme.Fonts = {
    Heading = Enum.Font.GothamBold,
    Body = Enum.Font.Gotham,
    Mono = Enum.Font.Code,
}

return Theme
`),
    file('src/StarterPlayer/StarterPlayerScripts/UI/UIKit.lua', `-- UIKit — fabrique de composants d'interface (panneaux, boutons, labels, listes).
local TweenService = game:GetService("TweenService")

local Theme = require(script.Parent.Theme)

local UIKit = {}

local function merge(defaults, props)
    local result = {}
    for key, value in pairs(defaults) do
        result[key] = value
    end
    for key, value in pairs(props or {}) do
        result[key] = value
    end
    return result
end

function UIKit.create(className, props)
    local instance = Instance.new(className)
    local parent = nil
    for key, value in pairs(props or {}) do
        if key == "Parent" then
            parent = value
        else
            instance[key] = value
        end
    end
    if parent then
        instance.Parent = parent
    end
    return instance
end

function UIKit.corner(parent, radius)
    local corner = Instance.new("UICorner")
    corner.CornerRadius = UDim.new(0, radius or 10)
    corner.Parent = parent
    return corner
end

function UIKit.stroke(parent, color, thickness)
    local stroke = Instance.new("UIStroke")
    stroke.Color = color or Theme.Colors.Accent
    stroke.Thickness = thickness or 1
    stroke.Transparency = 0.45
    stroke.ApplyStrokeMode = Enum.ApplyStrokeMode.Border
    stroke.Parent = parent
    return stroke
end

function UIKit.padding(parent, amount)
    local padding = Instance.new("UIPadding")
    padding.PaddingTop = UDim.new(0, amount or 8)
    padding.PaddingBottom = UDim.new(0, amount or 8)
    padding.PaddingLeft = UDim.new(0, amount or 8)
    padding.PaddingRight = UDim.new(0, amount or 8)
    padding.Parent = parent
    return padding
end

function UIKit.tween(instance, duration, goals)
    local info = TweenInfo.new(duration or 0.2, Enum.EasingStyle.Quad, Enum.EasingDirection.Out)
    local tween = TweenService:Create(instance, info, goals)
    tween:Play()
    return tween
end

function UIKit.panel(props)
    local defaults = {
        BackgroundColor3 = Theme.Colors.Panel,
        BackgroundTransparency = 0.08,
        BorderSizePixel = 0,
        Parent = nil,
    }
    local frame = UIKit.create("Frame", merge(defaults, props))
    UIKit.corner(frame, props.CornerRadius or 12)
    UIKit.stroke(frame, props.StrokeColor or Theme.Colors.Accent, props.StrokeThickness or 1)
    return frame
end

function UIKit.label(props)
    local defaults = {
        BackgroundTransparency = 1,
        Font = Theme.Fonts.Body,
        TextColor3 = Theme.Colors.Text,
        TextSize = 16,
        TextXAlignment = Enum.TextXAlignment.Left,
        TextYAlignment = Enum.TextYAlignment.Center,
        TextWrapped = true,
        RichText = false,
        Parent = nil,
    }
    return UIKit.create("TextLabel", merge(defaults, props))
end

function UIKit.button(props)
    local defaults = {
        BackgroundColor3 = Theme.Colors.Accent,
        BackgroundTransparency = 0,
        BorderSizePixel = 0,
        AutoButtonColor = false,
        Font = Theme.Fonts.Heading,
        TextColor3 = Theme.Colors.Text,
        TextSize = 15,
        Text = "",
        Parent = nil,
    }
    local button = UIKit.create("TextButton", merge(defaults, props))
    UIKit.corner(button, props.CornerRadius or 10)
    local baseColor = button.BackgroundColor3
    button.MouseEnter:Connect(function()
        UIKit.tween(button, 0.12, { BackgroundColor3 = baseColor:Lerp(Color3.new(1, 1, 1), 0.2) })
    end)
    button.MouseLeave:Connect(function()
        UIKit.tween(button, 0.12, { BackgroundColor3 = baseColor })
    end)
    if props.OnClick then
        button.MouseButton1Click:Connect(props.OnClick)
    end
    return button
end

function UIKit.scroll(props)
    local defaults = {
        BackgroundTransparency = 1,
        BorderSizePixel = 0,
        ScrollBarThickness = 4,
        ScrollBarImageColor3 = Theme.Colors.Accent,
        CanvasSize = UDim2.new(0, 0, 1, 0),
        AutomaticCanvasSize = Enum.AutomaticSize.Y,
        ScrollingDirection = Enum.ScrollingDirection.Y,
        Parent = nil,
    }
    return UIKit.create("ScrollingFrame", merge(defaults, props))
end

return UIKit
`),
    file('src/StarterPlayer/StarterPlayerScripts/UI/Notifications.lua', `-- Notifications — messages temporaires (succès, erreurs, achats).
local Players = game:GetService("Players")

local Theme = require(script.Parent.Theme)
local UIKit = require(script.Parent.UIKit)

local Notifications = {}
local container = nil

local function ensureContainer()
    if container and container.Parent then
        return container
    end
    local gui = Players.LocalPlayer:WaitForChild("PlayerGui"):FindFirstChild("RBG_Notifications")
    if not gui then
        gui = Instance.new("ScreenGui")
        gui.Name = "RBG_Notifications"
        gui.ResetOnSpawn = false
        gui.IgnoreGuiInset = true
        gui.DisplayOrder = 10
        gui.Parent = Players.LocalPlayer:WaitForChild("PlayerGui")
    end
    local existing = gui:FindFirstChild("List")
    if not existing then
        existing = Instance.new("Frame")
        existing.Name = "List"
        existing.BackgroundTransparency = 1
        existing.Size = UDim2.new(0, 320, 1, 0)
        existing.Position = UDim2.new(0, 16, 0, 96)
        existing.Parent = gui
        local layout = Instance.new("UIListLayout")
        layout.Padding = UDim.new(0, 8)
        layout.SortOrder = Enum.SortOrder.LayoutOrder
        layout.Parent = existing
    end
    container = existing
    return container
end

function Notifications.show(text, duration)
    local parent = ensureContainer()
    local card = UIKit.panel({
        Parent = parent,
        Size = UDim2.new(1, 0, 0, 0),
        AutomaticSize = Enum.AutomaticSize.Y,
        BackgroundColor3 = Theme.Colors.PanelLight,
        LayoutOrder = os.clock() * 1000,
    })
    UIKit.padding(card, 10)
    local label = UIKit.label({
        Parent = card,
        Text = tostring(text),
        TextSize = 14,
        Size = UDim2.new(1, 0, 1, 0),
        AutomaticSize = Enum.AutomaticSize.Y,
        TextXAlignment = Enum.TextXAlignment.Center,
    })
    label.Size = UDim2.new(1, 0, 1, 0)
    local function close()
        if card.Parent then
            UIKit.tween(card, 0.2, { BackgroundTransparency = 1 })
            task.wait(0.2)
            card:Destroy()
        end
    end
    task.delay(duration or 3, close)
    return card
end

return Notifications
`),
    file('src/StarterPlayer/StarterPlayerScripts/UI/Hud.lua', `-- Hud — interface de jeu complète : compteur, clic, améliorations, boutique, mondes, pets, bases, rebirth.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Players = game:GetService("Players")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameConfig = require(Shared:WaitForChild("GameConfig"))
local Util = require(Shared:WaitForChild("Util"))
local Theme = require(script.Parent.Theme)
local UIKit = require(script.Parent.UIKit)

local Hud = {}
Hud.state = nil
Hud.actions = nil
Hud.gui = nil

local MAX_UPGRADE_ROWS = 18
local upgradeList = {}
local hudRefs = {}
local rowSignature = ""
local activeWindow = nil

local function upgradeCost(upgrade, level)
    return math.floor(upgrade.BaseCost * (upgrade.CostScale ^ level))
end

local function currencyLabel(amount)
    return GameConfig.Game.CurrencyIcon .. " " .. Util.formatNumber(amount)
end

-- Bouton principal de clic (avec animation)
local function popClick()
    local button = hudRefs.clickButton
    if button then
        UIKit.tween(button, 0.08, { Size = UDim2.new(0, 190, 0, 70) })
        task.delay(0.09, function()
            if button.Parent then
                UIKit.tween(button, 0.14, { Size = UDim2.new(0, 200, 0, 76) })
            end
        end)
    end
end

local function closeWindow()
    if activeWindow then
        activeWindow:Destroy()
        activeWindow = nil
    end
end

local function openWindow(title, builder)
    closeWindow()
    local gui = Hud.gui
    if not gui then
        return
    end
    local modal = UIKit.panel({
        Parent = gui,
        Name = "Window",
        Size = UDim2.new(0, 520, 0, 420),
        Position = UDim2.new(0.5, -260, 0.5, -210),
        BackgroundColor3 = Theme.Colors.Panel,
        BackgroundTransparency = 0.02,
        CornerRadius = 16,
    })
    modal.Size = UDim2.new(0, 520, 0, 420)
    modal.Position = UDim2.new(0.5, -260, 0.5, -210)
    activeWindow = modal

    local header = UIKit.label({
        Parent = modal,
        Text = title,
        Font = Theme.Fonts.Heading,
        TextSize = 20,
        Size = UDim2.new(1, -100, 0, 44),
        Position = UDim2.new(0, 18, 0, 8),
    })
    header.Size = UDim2.new(1, -100, 0, 44)
    header.Position = UDim2.new(0, 18, 0, 8)

    local closeButton = UIKit.button({
        Parent = modal,
        Text = "✕",
        Size = UDim2.new(0, 34, 0, 34),
        Position = UDim2.new(1, -48, 0, 12),
        BackgroundColor3 = Theme.Colors.Danger,
        OnClick = closeWindow,
    })
    closeButton.Size = UDim2.new(0, 34, 0, 34)
    closeButton.Position = UDim2.new(1, -48, 0, 12)

    local scroll = UIKit.scroll({
        Parent = modal,
        Size = UDim2.new(1, -36, 1, -70),
        Position = UDim2.new(0, 18, 0, 56),
    })
    scroll.Size = UDim2.new(1, -36, 1, -70)
    scroll.Position = UDim2.new(0, 18, 0, 56)

    local layout = Instance.new("UIListLayout")
    layout.Padding = UDim.new(0, 8)
    layout.SortOrder = Enum.SortOrder.LayoutOrder
    layout.Parent = scroll

    builder(scroll)
    return modal
end

local function addRow(scroll, order, title, subtitle, buttonText, buttonColor, onClick)
    local row = UIKit.panel({
        Parent = scroll,
        Size = UDim2.new(1, -8, 0, 64),
        BackgroundColor3 = Theme.Colors.PanelLight,
        LayoutOrder = order,
        StrokeColor = Theme.Colors.Accent,
    })
    row.Size = UDim2.new(1, -8, 0, 64)
    local nameLabel = UIKit.label({
        Parent = row,
        Text = title,
        Font = Theme.Fonts.Heading,
        TextSize = 15,
        Size = UDim2.new(1, -130, 0, 26),
        Position = UDim2.new(0, 12, 0, 6),
    })
    nameLabel.Size = UDim2.new(1, -130, 0, 26)
    nameLabel.Position = UDim2.new(0, 12, 0, 6)
    local subLabel = UIKit.label({
        Parent = row,
        Text = subtitle,
        TextColor3 = Theme.Colors.Muted,
        TextSize = 12,
        Size = UDim2.new(1, -130, 0, 24),
        Position = UDim2.new(0, 12, 0, 32),
    })
    subLabel.Size = UDim2.new(1, -130, 0, 24)
    subLabel.Position = UDim2.new(0, 12, 0, 32)
    local action = UIKit.button({
        Parent = row,
        Text = buttonText,
        Size = UDim2.new(0, 108, 0, 40),
        Position = UDim2.new(1, -118, 0, 12),
        BackgroundColor3 = buttonColor,
        TextSize = 13,
        OnClick = onClick,
    })
    action.Size = UDim2.new(0, 108, 0, 40)
    action.Position = UDim2.new(0, 0, 0, 0)
    action.Position = UDim2.new(1, -118, 0, 12)
    return row
end

local function buildShop(scroll)
    for index, item in ipairs(GameConfig.Shop) do
        local details = item.Description or ""
        if item.Kind == "Boost" then
            details = details .. string.format(" (x%d, %s)", item.Value or 1, Util.formatDuration(item.Duration or 0))
        end
        local priceLabel = item.Kind == "GamePass" and "Roblox" or Util.formatNumber(item.Cost or 0)
        addRow(scroll, index, item.Name, details, priceLabel, Theme.Colors.Accent, function()
            if Hud.actions then
                Hud.actions("shop", item.Id)
            end
        end)
    end
end

local function buildWorlds(scroll)
    local state = Hud.state or {}
    local maxWorld = state.MaxWorld or 1
    for index, world in ipairs(GameConfig.Worlds) do
        local unlocked = index <= maxWorld
        local nextUnlock = index == maxWorld + 1
        local subtitle = string.format("Multiplicateur x%.2f — %s", world.Multiplier or 1, Util.formatDuration(0))
        local buttonText = unlocked and "Aller" or (nextUnlock and Util.formatNumber(world.Cost) or "Bloqué")
        local color = unlocked and Theme.Colors.Success or (nextUnlock and Theme.Colors.Accent or Theme.Colors.PanelLight)
        addRow(scroll, index, world.Name, "Multiplicateur x" .. tostring(world.Multiplier or 1), buttonText, color, function()
            if Hud.actions then
                Hud.actions("world", index)
            end
        end)
    end
end

local function buildPets(scroll)
    local state = Hud.state or {}
    for index, pet in ipairs(GameConfig.Pets) do
        local owned = (state.Pets and state.Pets[pet.Id]) or 0
        local subtitle = string.format("%s — bonus +%s%% par seconde", pet.Rarity, tostring(math.floor((pet.Value or 0) * 100)))
        if owned > 0 then
            subtitle = string.format("%s — possédé x%d", pet.Rarity, owned)
        end
        addRow(scroll, index, pet.Name, subtitle, Util.formatNumber(pet.Cost), Theme.Colors.Accent2, function()
            if Hud.actions then
                Hud.actions("pet", pet.Id)
            end
        end)
    end
end

local function buildBases(scroll)
    local state = Hud.state or {}
    local level = state.BaseLevel or 0
    for index, base in ipairs(GameConfig.Bases) do
        local owned = index <= level
        local subtitle = string.format("+%s par seconde — %s", Util.formatNumber(base.IncomePerSecond or 0), owned and ("possédée x" .. tostring(level)) or "à construire")
        addRow(scroll, index, base.Name, subtitle, owned and "Collecter" or Util.formatNumber(base.Cost), owned and Theme.Colors.Success or Theme.Colors.Accent, function()
            if Hud.actions then
                Hud.actions(owned and "collect" or "base", owned and base.Id or base.Id)
            end
        end)
    end
end

local function buildRebirth(scroll)
    local state = Hud.state or {}
    local requirement = state.RebirthRequirement or 0
    local rebirths = state.Rebirths or 0
    local text = UIKit.label({
        Parent = scroll,
        Size = UDim2.new(1, -8, 0, 90),
        Text = string.format("Renaissance %d active : multiplicateur x%.2f.\\nProchaine renaissance : %s %s.\\nTu repars avec tes pets (les améliorations sont remises à zéro).", rebirths, 1 + rebirths * (GameConfig.Rebirth.MultiplierPerRebirth or 0.25), Util.formatNumber(requirement), GameConfig.Game.CurrencyName),
        TextColor3 = Theme.Colors.Muted,
        TextSize = 14,
    })
    text.Size = UDim2.new(1, -8, 0, 90)
    local button = UIKit.button({
        Parent = scroll,
        Text = "RENAÎTRE",
        Size = UDim2.new(1, -8, 0, 52),
        BackgroundColor3 = Theme.Colors.Accent,
        OnClick = function()
            if Hud.actions then
                Hud.actions("rebirth")
            end
        end,
    })
    button.Size = UDim2.new(1, -8, 0, 52)
end

function Hud.showWindow(name)
    if name == "shop" then
        openWindow("Boutique", buildShop)
    elseif name == "worlds" then
        openWindow("Mondes", buildWorlds)
    elseif name == "pets" then
        openWindow("Pets (" .. tostring(#GameConfig.Pets) .. ")", buildPets)
    elseif name == "bases" then
        openWindow("Bases (" .. tostring(#GameConfig.Bases) .. ")", buildBases)
    elseif name == "rebirth" then
        openWindow("Renaissance", buildRebirth)
    else
        closeWindow()
    end
end

local function rebuildUpgradeRows()
    local state = Hud.state or {}
    local container = hudRefs.upgradeList
    if not container then
        return
    end
    for _, child in ipairs(container:GetChildren()) do
        if child:IsA("Frame") then
            child:Destroy()
        end
    end
    for index, upgrade in ipairs(upgradeList) do
        local level = (state.Upgrades and state.Upgrades[upgrade.Id]) or 0
        local cost = upgradeCost(upgrade, level)
        local affordable = (state.Currency or 0) >= cost and level < (upgrade.MaxLevel or 1)
        local title = string.format("%s — Nv %d/%d", upgrade.Name, level, upgrade.MaxLevel or 1)
        local subtitle = string.format("%s  |  %s", upgrade.Description, Util.formatNumber(cost) .. " " .. GameConfig.Game.CurrencyName)
        addRow(container, index, title, subtitle, affordable and "Améliorer" or Util.formatNumber(cost), affordable and Theme.Colors.Accent or Theme.Colors.PanelLight, function()
            if Hud.actions then
                Hud.actions("upgrade", upgrade.Id)
            end
        end)
    end
end

function Hud.setState(state)
    Hud.state = state
    if not Hud.gui then
        return
    end
    hudRefs.currency.Text = currencyLabel(state.Currency or 0)
    hudRefs.income.Text = string.format("+%s / s  •  clic : %s", Util.formatNumber(state.IncomePerSecond or 0), Util.formatNumber(state.ClickPower or 0))
    hudRefs.world.Text = string.format("Monde x%.2f  •  %s", state.WorldMultiplier or 1, GameConfig.Worlds[math.clamp(state.MaxWorld or 1, 1, #GameConfig.Worlds)].Name)
    hudRefs.rebirthText.Text = string.format("Renaissances : %d  •  pets x%.2f", state.Rebirths or 0, state.PetMultiplier or 1)

    local signature = {}
    for _, upgrade in ipairs(upgradeList) do
        local level = (state.Upgrades and state.Upgrades[upgrade.Id]) or 0
        local cost = upgradeCost(upgrade, level)
        local affordable = (state.Currency or 0) >= cost and level < (upgrade.MaxLevel or 1)
        table.insert(signature, tostring(level) .. (affordable and "+" or "-"))
    end
    local currentSignature = table.concat(signature, ",")
    if currentSignature ~= rowSignature then
        rowSignature = currentSignature
        rebuildUpgradeRows()
    end
end

function Hud.popClick()
    popClick()
end

function Hud.build(actions)
    Hud.actions = actions
    upgradeList = {}
    for _, upgrade in ipairs(GameConfig.Upgrades) do
        table.insert(upgradeList, upgrade)
        if #upgradeList >= MAX_UPGRADE_ROWS then
            break
        end
    end

    local gui = Instance.new("ScreenGui")
    gui.Name = "RBG_HUD"
    gui.ResetOnSpawn = false
    gui.IgnoreGuiInset = true
    gui.DisplayOrder = 5
    gui.Parent = Players.LocalPlayer:WaitForChild("PlayerGui")
    Hud.gui = gui

    local scale = Instance.new("UIScale")
    scale.Scale = 1
    scale.Parent = gui
    local viewport = workspace.CurrentCamera and workspace.CurrentCamera.ViewportSize or Vector2.new(1600, 900)
    if viewport.X < 760 then
        scale.Scale = 0.8
    end

    -- Compteur principal (haut gauche)
    local topPanel = UIKit.panel({
        Parent = gui,
        Size = UDim2.new(0, 300, 0, 84),
        Position = UDim2.new(0, 16, 0, 16),
        CornerRadius = 14,
    })
    hudRefs.currency = UIKit.label({
        Parent = topPanel,
        Text = currencyLabel(0),
        Font = Theme.Fonts.Heading,
        TextSize = 26,
        Size = UDim2.new(1, -24, 0, 36),
        Position = UDim2.new(0, 14, 0, 8),
    })
    hudRefs.income = UIKit.label({
        Parent = topPanel,
        Text = "+0 / s",
        TextColor3 = Theme.Colors.Muted,
        TextSize = 13,
        Size = UDim2.new(1, -24, 0, 26),
        Position = UDim2.new(0, 14, 0, 46),
    })

    -- Infos monde / rebirth (haut droite)
    local infoPanel = UIKit.panel({
        Parent = gui,
        Size = UDim2.new(0, 320, 0, 84),
        Position = UDim2.new(1, -336, 0, 16),
        CornerRadius = 14,
    })
    hudRefs.world = UIKit.label({
        Parent = infoPanel,
        Text = "Monde x1",
        Font = Theme.Fonts.Heading,
        TextSize = 15,
        Size = UDim2.new(1, -20, 0, 26),
        Position = UDim2.new(0, 12, 0, 10),
    })
    hudRefs.rebirthText = UIKit.label({
        Parent = infoPanel,
        Text = "Renaissances : 0",
        TextColor3 = Theme.Colors.Muted,
        TextSize = 13,
        Size = UDim2.new(1, -20, 0, 34),
        Position = UDim2.new(0, 12, 0, 38),
    })

    -- Panneau améliorations (gauche)
    local upgradesPanel = UIKit.panel({
        Parent = gui,
        Size = UDim2.new(0, 320, 0, 380),
        Position = UDim2.new(0, 16, 0, 112),
        CornerRadius = 14,
        BackgroundTransparency = 0.15,
    })
    local upgradesTitle = UIKit.label({
        Parent = upgradesPanel,
        Text = "AMÉLIORATIONS",
        Font = Theme.Fonts.Heading,
        TextSize = 15,
        TextColor3 = Theme.Colors.Accent,
        Size = UDim2.new(1, -20, 0, 30),
        Position = UDim2.new(0, 14, 0, 8),
    })
    local upgradeScroll = UIKit.scroll({
        Parent = upgradesPanel,
        Size = UDim2.new(1, -16, 1, -50),
        Position = UDim2.new(0, 8, 0, 42),
    })
    local upgradeLayout = Instance.new("UIListLayout")
    upgradeLayout.Padding = UDim.new(0, 6)
    upgradeLayout.SortOrder = Enum.SortOrder.LayoutOrder
    upgradeLayout.Parent = upgradeScroll
    hudRefs.upgradeList = upgradeScroll

    -- Bouton de clic géant
    if GameConfig.Game.Genre ~= "obby" then
        local clickButton = UIKit.button({
            Parent = gui,
            Text = "CLIQUE !",
            Font = Theme.Fonts.Heading,
            TextSize = 22,
            Size = UDim2.new(0, 200, 0, 76),
            Position = UDim2.new(0.5, -100, 1, -120),
            BackgroundColor3 = Theme.Colors.Accent,
            CornerRadius = 20,
        })
        clickButton.AnchorPoint = Vector2.new(0, 0)
        local gradient = Instance.new("UIGradient")
        gradient.Color = ColorSequence.new(Theme.Colors.Accent, Theme.Colors.Accent2)
        gradient.Rotation = 45
        gradient.Parent = clickButton
        clickButton.MouseButton1Click:Connect(function()
            if Hud.actions then
                Hud.actions("click")
            end
        end)
        hudRefs.clickButton = clickButton
        UIKit.stroke(clickButton, Theme.Colors.Accent2, 2)
    end

    -- Barre de navigation (bas)
    local nav = UIKit.panel({
        Parent = gui,
        Size = UDim2.new(0, 520, 0, 64),
        Position = UDim2.new(0.5, -260, 1, -72),
        CornerRadius = 16,
        BackgroundTransparency = 0.1,
    })
    local navLayout = Instance.new("UIListLayout")
    navLayout.FillDirection = Enum.FillDirection.Horizontal
    navLayout.Padding = UDim.new(0, 8)
    navLayout.HorizontalAlignment = Enum.HorizontalAlignment.Center
    navLayout.VerticalAlignment = Enum.VerticalAlignment.Center
    navLayout.Parent = nav

    local navButtons = {}
    if #GameConfig.Shop > 0 then
        table.insert(navButtons, { label = "Boutique", window = "shop", color = Theme.Colors.Accent })
    end
    if #GameConfig.Worlds > 0 then
        table.insert(navButtons, { label = "Mondes", window = "worlds", color = Theme.Colors.Accent2 })
    end
    if #GameConfig.Pets > 0 then
        table.insert(navButtons, { label = "Pets", window = "pets", color = Theme.Colors.Accent })
    end
    if #GameConfig.Bases > 0 then
        table.insert(navButtons, { label = "Bases", window = "bases", color = Theme.Colors.Accent2 })
    end
    if GameConfig.Rebirth.Enabled then
        table.insert(navButtons, { label = "Rebirth", window = "rebirth", color = Theme.Colors.Accent })
    end
    for _, info in ipairs(navButtons) do
        UIKit.button({
            Parent = nav,
            Text = info.label,
            Size = UDim2.new(0, 96, 0, 42),
            BackgroundColor3 = info.color,
            TextSize = 14,
            OnClick = function()
                Hud.showWindow(info.window)
            end,
        })
    end

    -- Étiquette de l'état de la sauvegarde
    local footer = UIKit.label({
        Parent = gui,
        Text = GameConfig.Game.Name .. " — généré par ROBLOX AI GAME BUILDER",
        TextColor3 = Theme.Colors.Muted,
        TextSize = 12,
        TextXAlignment = Enum.TextXAlignment.Right,
        Size = UDim2.new(0, 380, 0, 22),
        Position = UDim2.new(1, -396, 1, -30),
    })
    footer.Size = UDim2.new(0, 380, 0, 22)
    footer.Position = UDim2.new(1, -396, 1, -30)

    return Hud
end

return Hud
`),
    file('src/StarterPlayer/StarterPlayerScripts/Effects.lua', `-- Effects — effets visuels locaux (texte flottant au clic, particules de monde).
local TweenService = game:GetService("TweenService")
local Players = game:GetService("Players")

local Effects = {}

local function ensureLayer()
    local gui = Players.LocalPlayer:WaitForChild("PlayerGui"):FindFirstChild("RBG_Effects")
    if not gui then
        gui = Instance.new("ScreenGui")
        gui.Name = "RBG_Effects"
        gui.ResetOnSpawn = false
        gui.IgnoreGuiInset = true
        gui.DisplayOrder = 3
        gui.Parent = Players.LocalPlayer:WaitForChild("PlayerGui")
    end
    return gui
end

function Effects.floatText(text, color)
    local layer = ensureLayer()
    local label = Instance.new("TextLabel")
    label.Name = "FloatingGain"
    label.BackgroundTransparency = 1
    label.Font = Enum.Font.GothamBold
    label.Text = tostring(text)
    label.TextColor3 = color or Color3.fromRGB(250, 204, 21)
    label.TextStrokeTransparency = 0.4
    label.TextSize = 22
    label.Size = UDim2.new(0, 140, 0, 28)
    local offset = (math.random() - 0.5) * 90
    label.Position = UDim2.new(0.5, offset - 70, 1, -150)
    label.Parent = layer

    local info = TweenInfo.new(0.9, Enum.EasingStyle.Quad, Enum.EasingDirection.Out)
    local tween = TweenService:Create(label, info, {
        Position = UDim2.new(0.5, offset - 70, 1, -260),
        TextTransparency = 1,
        TextStrokeTransparency = 1,
    })
    tween:Play()
    task.delay(1, function()
        label:Destroy()
    end)
end

function Effects.worldParticles()
    task.spawn(function()
        while true do
            task.wait(0.6)
            local character = Players.LocalPlayer.Character
            if not character then
                continue
            end
            local root = character:FindFirstChild("HumanoidRootPart")
            if not root then
                continue
            end
            local part = Instance.new("Part")
            part.Name = "RBG_Spark"
            part.Anchored = true
            part.CanCollide = false
            part.CanTouch = false
            part.Material = Enum.Material.Neon
            part.Shape = Enum.PartType.Ball
            part.Size = Vector3.new(0.6, 0.6, 0.6)
            part.Color = Color3.fromRGB(139, 92, 246)
            part.Position = root.Position + Vector3.new((math.random() - 0.5) * 6, 1, (math.random() - 0.5) * 6)
            part.Parent = workspace
            local tween = TweenService:Create(part, TweenInfo.new(0.8), {
                Position = part.Position + Vector3.new(0, 3, 0),
                Size = Vector3.new(0.1, 0.1, 0.1),
                Transparency = 1,
            })
            tween:Play()
            tween.Completed:Connect(function()
                part:Destroy()
            end)
        end
    end)
end

return Effects
`),
    file('src/StarterPlayer/StarterPlayerScripts/ClientMain.client.lua', `-- ClientMain — point d'entrée client : HUD, réception de l'état serveur, envoi des actions.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameConfig = require(Shared:WaitForChild("GameConfig"))
local Net = require(Shared:WaitForChild("Net"))
local Util = require(Shared:WaitForChild("Util"))

local scriptsFolder = script.Parent
local UIFolder = scriptsFolder:WaitForChild("UI")
local Theme = require(UIFolder:WaitForChild("Theme"))
local Hud = require(UIFolder:WaitForChild("Hud"))
local Notifications = require(UIFolder:WaitForChild("Notifications"))
local Effects = require(scriptsFolder:WaitForChild("Effects"))

local lastClick = 0
local state = nil

local function actionHandler(action, argument)
    if action == "click" then
        local now = os.clock()
        if now - lastClick < 0.05 then
            return
        end
        lastClick = now
        Net.fire("Click")
        Effects.floatText("+" .. Util.formatNumber((state and state.ClickPower) or 1), Theme.Colors.Gold)
        Hud.popClick()
    elseif action == "upgrade" then
        Net.fire("BuyUpgrade", argument)
    elseif action == "shop" then
        Net.fire("BuyShopItem", argument)
    elseif action == "world" then
        Net.fire("SetWorld", argument)
    elseif action == "pet" then
        Net.fire("BuyPet", argument)
    elseif action == "base" then
        Net.fire("BuyBase", argument)
    elseif action == "collect" then
        Net.fire("CollectBase", argument)
    elseif action == "rebirth" then
        Net.fire("Rebirth")
    end
end

Hud.build(actionHandler)

local stateRemote = Net.get("State")
if stateRemote then
    stateRemote.OnClientEvent:Connect(function(payload, delivery)
        state = payload
        Hud.setState(payload)
    end)
end

local notifyRemote = Net.get("Notify")
if notifyRemote then
    notifyRemote.OnClientEvent:Connect(function(message)
        Notifications.show(message, 3.5)
    end)
end

task.spawn(function()
    task.wait(1)
    Net.fire("RequestState")
end)

if #GameConfig.Map.Zones > 1 then
    Effects.worldParticles()
end

print("[RBG] Interface client prête — " .. GameConfig.Game.Name .. " (" .. GameConfig.Game.GenreLabel .. ")")
`),
  ];
}
