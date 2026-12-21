--[[--------------------------------------------------------------------------
PortalStone Sensor

One addon, every number the combat log cannot see.

A combat log knows what you cast and what it hit. It does not know your talent
tree, your gear, your professions, your lockouts, or how long you have played;
none of that is in the format and no parser can recover it. This addon writes
those numbers into its own SavedVariables file, which PortalStone already reads,
so the app stops guessing about the things it used to guess at.

Rules this file follows, because the app depends on them:

  * It writes ONE global: PortalStoneDB. The one piece of client state it
    changes is combat logging, which it keeps ON: the log is what PortalStone
    is built on, and a session the game did not log is a session that never
    happened as far as the app can tell. If another addon turns it off, it is
    back on within a few seconds. The player is different: /combatlog off is
    respected until they turn it back on or next log in.
  * Every API call is guarded. Era clients, retail clients and custom servers do
    not have the same functions, and an addon that throws on a missing one is an
    addon that stops writing data. A number that cannot be read is simply absent.
  * It never writes while the player is in combat (talent and equipment events
    fire there, and poking the API mid-fight is noise). A snapshot is deferred to
    the next out-of-combat tick instead of dropped. Money is the exception: it
    is one cheap read, saved on every change. So is the ledger (purchases and
    consumables used), which has to see a potion drunk mid-fight: it only
    counts the bags and appends a line, no snapshot.
  * It is push, not poll: the game flushes SavedVariables on logout and /reload,
    which is exactly the cadence PortalStone samples at.
  * `history` keeps the last HISTORY_MAX spec observations, because a respec
    that happens between two logouts is invisible otherwise.

Commands: /psense (print the snapshot and logging state), /psense write
(force one now), /psense newlog (close the combat log file and start a new
one, e.g. for a raid to upload on its own), /psense log off (stop forcing
combat logging — a durable opt-out that survives /reload and login, for when
you want to run with logging fully off), /psense log on (resume) and
/psense ledger (what the purchase and use ledger has recorded and can see;
/psense ledger trace toggles a chat line for each bag change it judges).
--]]--------------------------------------------------------------------------

-- The client passes the folder name in. A hardcoded name that drifts from the
-- folder (it did, in a rename) means ADDON_LOADED never matches and nothing is saved.
local ADDON = ... or "PortalStone"
local SCHEMA = 2
local HISTORY_MAX = 40

-- A placeholder until ADDON_LOADED: the client loads SavedVariables after this
-- file runs and replaces the global, so the saved table is rebound there.
PortalStoneDB = PortalStoneDB or {}
local DB = PortalStoneDB
DB.schema = SCHEMA
DB.chars = DB.chars or {}

-- ---------------------------------------------------------------- helpers ---

-- Secret values: in battlegrounds, instances and combat the client can hand an
-- addon a "secret" value in place of a number or string. type() still says
-- "number", but arithmetic, comparison or concatenation on it throws, and it
-- taints the addon. A secret is unreadable by design, so it is treated exactly
-- like a missing API: the number is absent. Clients without the system have no
-- issecretvalue, and nothing is ever secret there.
local isSecretValue = type(issecretvalue) == "function" and issecretvalue or nil
local isSecretTable = type(issecrettable) == "function" and issecrettable or nil

local function secret(v)
  if v == nil or not isSecretValue then return false end
  return isSecretValue(v) and true or false
end

-- nil for a secret; a table loses its secret fields (info tables from C_ APIs
-- can mix readable and secret fields), down to a few levels of nesting.
local function scrub(v, depth)
  if v == nil or not isSecretValue then return v end
  if isSecretValue(v) then return nil end
  if type(v) ~= "table" then return v end
  if isSecretTable and isSecretTable(v) then return nil end
  depth = depth or 0
  for k, x in pairs(v) do
    if isSecretValue(x) then
      v[k] = nil
    elseif type(x) == "table" and depth < 3 then
      v[k] = scrub(x, depth + 1)
    end
  end
  return v
end

-- Call an API only if it exists. Custom servers drop functions; a missing one
-- must be an absent number, never an error in the middle of a snapshot. Eight
-- return values, because the skill-line and lockout APIs return seven. A secret
-- return is absent too (see above).
local function safe(fn, ...)
  if type(fn) ~= "function" then return nil end
  local ok, a, b, c, d, e, f, g, h = pcall(fn, ...)
  if not ok then return nil end
  if not isSecretValue then return a, b, c, d, e, f, g, h end
  return scrub(a), scrub(b), scrub(c), scrub(d), scrub(e), scrub(f), scrub(g), scrub(h)
end

local function round2(v)
  if type(v) ~= "number" or secret(v) then return nil end
  return math.floor(v * 100 + 0.5) / 100
end

-- A table with no keys is noise in the SavedVariables file: write nil instead.
local function orNil(t)
  if type(t) ~= "table" then return nil end
  if next(t) == nil then return nil end
  return t
end

local function trim(s)
  if type(s) ~= "string" then return nil end
  return (string.gsub(s, "^%s*(.-)%s*$", "%1"))
end

-- --------------------------------------------------------------- identity ---

-- Classic Forever (project 18) gives characters a first and last name, and
-- UnitName returns only the first. Two characters sharing one would overwrite
-- each other. Elsewhere UnitFullName's second return is the realm, not a surname.
local function playerName()
  local name = safe(UnitName, "player")
  if not name or WOW_PROJECT_ID ~= 18 then return name end
  local first, surname = safe(UnitFullName, "player")
  if first and type(surname) == "string" and surname ~= "" then return first .. " " .. surname end
  return name
end

-- The client answers "" until it has loaded the zone, and in Lua "" is true.
local function currentZone()
  local zone = safe(GetRealZoneText)
  if zone == nil or zone == "" then zone = safe(GetZoneText) end
  if zone ~= "" then return zone end
  return nil
end

local function identity()
  local name = playerName()
  if not name then return nil end
  local _, class = safe(UnitClass, "player")
  -- UnitRace's second return is the locale-independent token ("Scourge", "NightElf"), and it is what
  -- has always been stored as `race`.
  local _, race = safe(UnitRace, "player")
  local faction = safe(UnitFactionGroup, "player")
  local guild = safe(GetGuildInfo, "player")
  return {
    name = name,
    realm = safe(GetRealmName),
    guid = safe(UnitGUID, "player"), -- retail only; the log carries the guid anyway
    class = class,
    race = race,
    -- UnitSex is 1 unknown / 2 male / 3 female. Stored raw; the log never carries it.
    sex = safe(UnitSex, "player"),
    faction = faction,
    guild = guild,
    level = safe(UnitLevel, "player"),
    zone = currentZone(),
  }
end

-- ------------------------------------------------------------------- spec ---
--
-- Vanilla/era has three talent tabs and no "specialization": the build IS the
-- answer, so the string is 0/31/20 and the spec name is the tab with the most
-- points. Retail has GetSpecialization and named trees; when that exists it
-- wins, and the tabs are still recorded because a benchmark wants the build.
--
-- WoW Forever has the same three trees but none of the talent tab functions:
-- they are node groups inside the class's one trait tree.

local function classicTrees()
  local out = {}
  for i = 1, safe(GetNumTalentTabs) or 0 do
    local name, _, spent = safe(GetTalentTabInfo, i)
    if name then out[#out + 1] = { name = name, points = spent or 0 } end
  end
  return out
end

local function traitTrees()
  if not (C_Traits and C_ClassTalents) then return {} end
  local config = safe(C_ClassTalents.GetActiveConfigID)
  if not config then return {} end
  local info = safe(C_Traits.GetConfigInfo, config)
  local tree = info and info.treeIDs and info.treeIDs[1]
  if not tree then return {} end
  local groups = safe(C_Traits.GetGroupDisplayInfoByTreeID, tree)
  if type(groups) ~= "table" then return {} end
  table.sort(groups, function(a, b) return (a.orderIndex or 0) < (b.orderIndex or 0) end)

  local ids = {}
  for i = 1, #groups do ids[i] = groups[i].groupID end
  local spent = {}
  -- Matched by id: the answer is not promised in the order asked.
  for _, group in ipairs(safe(C_Traits.GetGroupCurrencyInfo, config, ids) or {}) do
    local currency = group.currencyInfos and group.currencyInfos[1]
    if currency then spent[group.traitNodeGroupID] = currency.spent end
  end

  local out = {}
  for i = 1, #groups do
    local name = groups[i].displayName
    if name then out[#out + 1] = { name = name, points = spent[groups[i].groupID] or 0 } end
  end
  return out
end

local function specSnapshot()
  local spec = { updated = time() }

  -- Retail / Wrath+ named specialization, guarded: era clients do not have it.
  if type(GetSpecialization) == "function" then
    local id = safe(GetSpecialization)
    if id then
      spec.id = id
      local name, _, _, icon = safe(GetSpecializationInfo, id)
      spec.name = name
      if icon then spec.icon = icon end
    end
  end

  -- Talent trees, which every classic-flavoured client has.
  local trees = classicTrees()
  if #trees == 0 then trees = traitTrees() end
  if #trees > 0 then
    local parts, points = {}, 0
    local best, bestPoints = nil, 0
    for i, tree in ipairs(trees) do
      parts[i] = tostring(tree.points)
      points = points + tree.points
      if tree.points > bestPoints then best, bestPoints = tree.name, tree.points end
    end
    spec.tabs = trees
    spec.build = table.concat(parts, "/")
    spec.points = points
    spec.tab = best
    -- Retail already answered with a real spec name; only fall back when it did not.
    if not spec.name then spec.name = best end
  end

  -- Dual spec / talent groups: which one is active matters as much as the build.
  local group = safe(GetActiveTalentGroup)
  if group then spec.group = group end
  local groups = safe(GetNumTalentGroups)
  if groups then spec.groups = groups end

  -- The role the client would assign, when the client can say.
  local role = safe(UnitGroupRolesAssigned, "player")
  if role and role ~= "NONE" then spec.role = role end

  if not spec.name and not spec.build then return nil end
  return spec
end

-- Where the spec sits in a character's history: deduplicated by (name, build),
-- because PLAYER_TALENT_UPDATE fires on every point spent and only the finished
-- build is worth a row.
local function rememberSpec(char, spec)
  if not spec then return end
  local label = (spec.name or "?") .. "|" .. (spec.build or "?")
  local history = char.history
  if type(history) ~= "table" then history = {}; char.history = history end
  local last = history[#history]
  if last and last.key == label then
    last.points = spec.points
    last.at = spec.updated
    return
  end
  history[#history + 1] = {
    key = label,
    spec = spec.name,
    build = spec.build,
    points = spec.points,
    group = spec.group,
    at = spec.updated,
  }
  -- Oldest out first: this is a log of changes, not an archive.
  while #history > HISTORY_MAX do table.remove(history, 1) end
end

-- ------------------------------------------------------------------ stats ---

local function statsSnapshot()
  local s = {}
  s.str = safe(UnitStat, "player", 1)
  s.agi = safe(UnitStat, "player", 2)
  s.sta = safe(UnitStat, "player", 3)
  s.int = safe(UnitStat, "player", 4)
  s.spi = safe(UnitStat, "player", 5)
  s.armor = safe(UnitArmor, "player")
  s.health = safe(UnitHealthMax, "player")
  s.mana = safe(UnitManaMax, "player")
  if not s.mana then
    local mana = safe(UnitPowerMax, "player", 0) -- 0 = mana, and 0 for classes without it
    if mana and mana > 0 then s.mana = mana end
  end
  s.attackPower = safe(UnitAttackPower, "player")
  s.rangedAttackPower = safe(UnitRangedAttackPower, "player")
  s.spellBonusHealing = safe(GetSpellBonusHealing)
  s.spellBonusDamage = safe(GetSpellBonusDamage, 2) -- 2 = holy; schools differ per class
  s.critMelee = round2(safe(GetCritChance))
  s.critRanged = round2(safe(GetRangedCritChance))
  s.critSpell = round2(safe(GetSpellCritChance, 2))
  s.dodge = round2(safe(GetDodgeChance))
  s.parry = round2(safe(GetParryChance))
  s.block = round2(safe(GetBlockChance))
  return orNil(s)
end

-- ------------------------------------------------------------------- gear ---
--
-- Item level is the one number a benchmark needs and the log cannot give: the
-- log names abilities, never what you were wearing while casting them.

local function gearSnapshot()
  local g = { slots = {} }
  local sum, rated, equipped = 0, 0, 0
  for slot = 0, 19 do
    local link = safe(GetInventoryItemLink, "player", slot)
    if link then
      local name, _, quality, ilvl = safe(C_Item and C_Item.GetItemInfo or GetItemInfo, link)
      local id = tonumber(string.match(link, "item:(%d+)"))
      if id then
        g.slots[slot] = { id = id, ilvl = ilvl, quality = quality, name = name }
        equipped = equipped + 1
        -- A shirt (4) or tabard (19) is item level 1 and says nothing about gear.
        if ilvl and slot ~= 4 and slot ~= 19 then
          sum = sum + ilvl
          rated = rated + 1
        end
      end
    end
  end
  -- Keep the snapshot whenever anything is equipped, even if the client has not cached item info
  -- yet (GetItemInfo returns nil for a short while right after login). The item *ids* are available
  -- from the link immediately; item level is an average that can fill in on a later flush.
  -- Discarding everything for a missing ilvl threw away the ids too.
  if equipped == 0 then return nil end
  g.ilvl = rated > 0 and math.floor(sum / rated + 0.5) or nil
  g.equipped = equipped
  return g
end

-- ------------------------------------------------------------ professions ---

-- Clients without the skill list (WoW Forever, retail) answer with up to five
-- profession indexes, with nil in the place of each one not learned.
local function learnedProfessions()
  local a, b, c, d, e = safe(GetProfessions)
  local indexes = { a, b, c, d, e }
  local out = {}
  for i = 1, 5 do
    if indexes[i] then
      local name, _, rank, maxRank, _, _, _, modifier = safe(GetProfessionInfo, indexes[i])
      if name and maxRank and maxRank > 0 and (rank or 0) > 0 then
        out[#out + 1] = { name = name, skill = rank, max = maxRank, modifier = modifier }
      end
    end
  end
  return orNil(out)
end

local function professionsSnapshot()
  local lines = safe(GetNumSkillLines)
  if not lines then return learnedProfessions() end
  local out = {}
  for i = 1, lines do
    local name, header, _, rank, _, modifier, maxRank = safe(GetSkillLineInfo, i)
    -- Second profession skills are headers; a profession is a non-header line
    -- that has a maximum rank and something spent in it.
    if name and not header and maxRank and maxRank > 0 and (rank or 0) > 0 then
      out[#out + 1] = { name = name, skill = rank, max = maxRank, modifier = modifier }
    end
  end
  return orNil(out)
end

-- --------------------------------------------------------------- lockouts ---
--
-- Saved instances are the only local evidence that a reset has been spent, and
-- they say which bosses are already down without needing the raid to be logged.

local function lockoutsSnapshot()
  local n = safe(GetNumSavedInstances)
  if not n or n == 0 then return nil end
  local out = {}
  for i = 1, n do
    local name, id, reset, difficulty, locked, extended, remaining = safe(GetSavedInstanceInfo, i)
    if name then
      out[#out + 1] = {
        name = name,
        id = id,
        reset = reset,
        difficulty = difficulty,
        locked = locked and true or nil,
        extended = extended and true or nil,
        remaining = remaining,
      }
    end
  end
  return orNil(out)
end

-- ---------------------------------------------------------------- grouping ---

local function groupSnapshot()
  local party = safe(GetNumPartyMembers) or 0
  local raid = safe(GetNumRaidMembers) or 0
  local prefix, count = "party", party
  if raid > 0 then prefix, count = "raid", raid end
  -- Newer clients count the whole group, the player included.
  local members = safe(GetNumGroupMembers)
  if members then
    if safe(IsInRaid) then
      prefix, count = "raid", members
    else
      prefix, count = "party", math.max(members - 1, 0)
    end
  end
  if count == 0 then return nil end
  local out = {}
  for i = 1, count do
    local unit = prefix .. i
    local name = safe(UnitName, unit)
    if name then
      local _, class = safe(UnitClass, unit)
      local role = safe(UnitGroupRolesAssigned, unit)
      out[#out + 1] = {
        name = name,
        class = class,
        level = safe(UnitLevel, unit),
        role = (role and role ~= "NONE") and role or nil,
      }
    end
  end
  return orNil(out)
end

-- ------------------------------------------------------------------- write ---

-- The key a character is stored under: name and realm. Schema 1 used the name
-- alone, so two characters with one name on two realms of the same account
-- wrote over each other's history. A client with no realm API keeps the name.
local function charKey()
  local name = playerName()
  if not name then return nil end
  local realm = safe(GetRealmName)
  if type(realm) == "string" and realm ~= "" then return name .. "-" .. realm end
  return name
end

-- Move this character's schema-1 entry to its schema-2 key, once. Only the
-- character logged in can be moved: it is the only one whose realm is known
-- for certain, so an entry recorded on another realm is left where it is.
local function adoptLegacy(id, key)
  if key == id.name or DB.chars[key] ~= nil then return end
  local old = DB.chars[id.name]
  if type(old) ~= "table" then return end
  local realm = type(old.meta) == "table" and old.meta.realm or nil
  if realm ~= nil and realm ~= id.realm then return end
  DB.chars[key] = old
  DB.chars[id.name] = nil
end

-- Played time ---------------------------------------------------------------
local requestPlayed
-- RequestTimePlayed() answers every chat frame with "Total time played ...",
-- the same as typing /played. The asks this addon makes are hidden: the chat
-- frames that listen for TIME_PLAYED_MSG are taken off it for the one reply
-- and put back right after, so a /played the player types still shows.
local PLAYED_EVERY = 15 * 60 -- seconds between asks the player did not need
local PLAYED_GIVE_UP = 10 -- put the chat frames back if no reply comes
local playedAskedAt = nil -- GetTime() of the last ask
local mutedFrames = nil -- chat frames taken off TIME_PLAYED_MSG, while waiting
local unmuteAt = nil -- when to put them back

local function muteChatPlayed()
  if mutedFrames then return end
  mutedFrames = {}
  for i = 1, (NUM_CHAT_WINDOWS or 10) do
    local cf = _G["ChatFrame" .. i]
    if cf and cf.IsEventRegistered and cf:IsEventRegistered("TIME_PLAYED_MSG") then
      cf:UnregisterEvent("TIME_PLAYED_MSG")
      mutedFrames[#mutedFrames + 1] = cf
    end
  end
end

local function unmuteChatPlayed()
  if not mutedFrames then return end
  for _, cf in ipairs(mutedFrames) do
    pcall(cf.RegisterEvent, cf, "TIME_PLAYED_MSG")
  end
  mutedFrames = nil
  unmuteAt = nil
end

requestPlayed = function(force)
  if type(RequestTimePlayed) ~= "function" then return end
  local now = GetTime and GetTime() or 0
  if not force and playedAskedAt and now - playedAskedAt < PLAYED_EVERY then return end
  if mutedFrames then return end -- an ask is already out
  playedAskedAt = now
  muteChatPlayed()
  unmuteAt = now + PLAYED_GIVE_UP
  if not pcall(RequestTimePlayed) then unmuteChatPlayed() end
end

local function snapshot(reason)
  local id = identity()
  if not id or not id.name then return end
  local key = charKey() or id.name
  adoptLegacy(id, key)
  local char = DB.chars[key]
  if type(char) ~= "table" then char = {}; DB.chars[key] = char end

  -- Not loaded yet is not nowhere: keep the last zone the client did name.
  if not id.zone and char.meta and char.meta.zone ~= "" then id.zone = char.meta.zone end
  char.meta = id
  char.meta.updated = time()
  char.schema = SCHEMA

  local spec = specSnapshot()
  if spec then
    char.spec = spec
    rememberSpec(char, spec)
  end

  char.stats = statsSnapshot() or char.stats
  char.gear = gearSnapshot() or char.gear
  char.professions = professionsSnapshot() or char.professions
  char.lockouts = lockoutsSnapshot()
  char.group = groupSnapshot()

  local xp, xpMax = safe(UnitXP, "player"), safe(UnitXPMax, "player")
  if xp and xpMax and xpMax > 0 then
    char.xp = { level = id.level, current = xp, max = xpMax, rested = safe(GetXPExhaustion) }
  else
    char.xp = nil
  end

  char.money = safe(GetMoney)
  char.last_reason = reason
  DB.updated = char.meta.updated

  -- Played time only arrives as an event; the handler fills it in a moment
  -- later. Not on every snapshot: each ask prints two lines in chat, and a
  -- profession skill-up alone sets off a snapshot.
  requestPlayed(reason == "load" or reason == "level")
end

-- Gold changes far more often than anything else here, so it is written on its
-- own, straight into the character's existing entry. Not at logout: WoW Forever
-- answers GetMoney() with 0 by then, which would erase the real figure.
local function recordMoney()
  local key = charKey()
  local char = key and DB.chars[key]
  local money = safe(GetMoney)
  if not char or not money then return false end
  char.money = money
  if char.meta then char.meta.updated = time() end
  DB.updated = time()
  return true
end

-- Like gold, the zone is written on its own as it changes.
local function recordZone()
  local key = charKey()
  local char = key and DB.chars[key]
  local zone = currentZone()
  if not char or not char.meta or not zone then return end
  char.meta.zone = zone
  char.meta.updated = time()
  DB.updated = char.meta.updated
end

-- ----------------------------------------------------------------- ledger ---
--
-- Two short logs the app turns into "what did that raid cost me": what you
-- bought (and for how much), and which consumables left your bags, when, and
-- in which instance. Nothing here needs another addon, and nothing here scans
-- the auction house: prices beyond what you paid come from whatever auction
-- addon the player already runs, read by the app.
--
--   char.buys = { { t = time(), id = itemID, n = count, c = copper, src = "vendor"|"ah" }, ... }
--   char.uses = { { t = time(), id = itemID, n = count, zone = name, kind = "raid"|"party"|..., diff = id }, ... }
--   DB.items[itemID] = { name = "Major Mana Potion", sub = subclassID }
--
-- A purchase is written only once the gold has actually left: a click starts
-- a pending purchase and the next drop in money confirms it (a full bag or a
-- lost bid never shows up as spent gold). A use is a consumable count going
-- down in the bags within a moment of the player casting or using an item,
-- with no vendor, mailbox, bank or trade window open, so selling, mailing or
-- banking a potion is not a use.

local BUYS_MAX = 400
local USES_MAX = 1500
local CONSUMABLE = 0 -- item class: potions, elixirs, flasks, food, scrolls, oils, bandages, runes
local USE_WINDOW = 3 -- seconds between a cast and the bag change it caused
local CAST_AFTER = 1 -- seconds a bag change waits for a cast that comes after it
local PENDING_FOR = 10 -- seconds a click waits for the gold to move

local bagCounts = nil -- itemID -> count, consumables only
local lastSignal = -100 -- GetTime() of the player's last cast or item use
local busy = {} -- open windows that move items without using them
local pending = {} -- purchases clicked but not yet paid for
local drops = {} -- bag decreases seen before the cast that explains them
local lastMoney = nil
local trace = false -- /psense ledger trace: say in chat what the ledger saw and why

local function note(msg)
  if trace and DEFAULT_CHAT_FRAME then DEFAULT_CHAT_FRAME:AddMessage("|cff8080ffPortalStone ledger|r " .. msg) end
end

local function ledgerChar()
  local key = charKey()
  local char = key and DB.chars[key]
  if type(char) ~= "table" then return nil end
  return char
end

local function push(list, entry, max)
  list[#list + 1] = entry
  while #list > max do table.remove(list, 1) end
end

local function itemIdFromLink(link)
  if type(link) ~= "string" then return nil end
  local id = string.match(link, "item:(%d+)")
  return id and tonumber(id) or nil
end

-- classID and subclassID, from the instant lookup when the client has it,
-- else GetItemInfo's 12th and 13th returns (past what safe() passes on).
-- Newer clients keep these in C_Item only; the bare globals are gone there.
local function itemApi(name)
  local fn = C_Item and C_Item[name]
  if type(fn) == "function" then return fn end
  fn = (_G or {})[name]
  if type(fn) == "function" then return fn end
  return nil
end

local function itemClass(id)
  local _, _, _, _, _, classID, subID = safe(itemApi("GetItemInfoInstant"), id)
  local info = itemApi("GetItemInfo")
  if classID == nil and info then
    local ok, _, _, _, _, _, _, _, _, _, _, _, c, s = pcall(info, id)
    if ok then classID, subID = scrub(c), scrub(s) end
  end
  return classID, subID
end

local function rememberItem(id)
  if not id then return end
  DB.items = DB.items or {}
  local known = DB.items[id]
  if type(known) == "table" and known.name then return end
  local name = safe(itemApi("GetItemInfo"), id)
  local _, sub = itemClass(id)
  if name or sub then DB.items[id] = { name = name, sub = sub } end
end

local function isConsumable(id)
  local classID = itemClass(id)
  -- A client with no class lookup at all counts everything; the cast check still guards uses.
  return classID == nil or classID == CONSUMABLE
end

local function containerSlots(bag)
  if C_Container and C_Container.GetContainerNumSlots then return safe(C_Container.GetContainerNumSlots, bag) or 0 end
  return safe(GetContainerNumSlots, bag) or 0
end

local function containerItem(bag, slot)
  if C_Container and C_Container.GetContainerItemInfo then
    local info = safe(C_Container.GetContainerItemInfo, bag, slot)
    if type(info) == "table" then return info.itemID, info.stackCount end
    return nil
  end
  local _, count, _, _, _, _, link, _, _, id = safe(GetContainerItemInfo, bag, slot)
  return id or itemIdFromLink(link), count
end

local function countBags()
  local counts = {}
  for bag = 0, (NUM_BAG_SLOTS or 4) do
    for slot = 1, containerSlots(bag) do
      local id, count = containerItem(bag, slot)
      if id and isConsumable(id) then counts[id] = (counts[id] or 0) + (count or 1) end
    end
  end
  return counts
end

local function isBusy()
  for _, open in pairs(busy) do
    if open then return true end
  end
  return false
end

local function instanceNow()
  local name, kind, diff = safe(GetInstanceInfo)
  if not name or kind == nil then return nil, nil, nil end
  return name, kind, diff
end

local function busyNames()
  local out = {}
  for name, open in pairs(busy) do
    if open then out[#out + 1] = name end
  end
  table.sort(out)
  return table.concat(out, ", ")
end

local function logUse(char, d)
  char.uses = char.uses or {}
  push(char.uses, { t = d.t, id = d.id, n = d.n, zone = d.zone, kind = d.kind, diff = d.diff }, USES_MAX)
  rememberItem(d.id)
  note("use: " .. d.n .. "x item " .. d.id .. (d.zone and (" in " .. d.zone) or ""))
end

-- The cast arrived after the bag change (the client can send them in either
-- order): the decreases waiting for it within the window were uses.
local function castSeen(now)
  if #drops == 0 then return end
  local char = ledgerChar()
  if char and not isBusy() then
    for _, d in ipairs(drops) do
      if now - d.at <= CAST_AFTER then logUse(char, d) end
    end
  end
  drops = {}
end

-- The bags changed: anything consumable that went down next to a cast was used.
local function bagsChanged(now)
  local fresh = countBags()
  local before = bagCounts
  bagCounts = fresh
  if not before then
    note("bags changed before the first count; skipped")
    return
  end
  local zone, kind, diff = instanceNow()
  local recent = now - lastSignal <= USE_WINDOW
  local kept = {}
  for _, d in ipairs(drops) do
    if now - d.at <= CAST_AFTER then kept[#kept + 1] = d end
  end
  drops = kept
  for id, was in pairs(before) do
    local left = fresh[id] or 0
    if left < was then
      local d = { at = now, t = time(), id = id, n = was - left, zone = zone, kind = kind, diff = diff }
      if isBusy() then
        note(d.n .. "x item " .. id .. " left the bags with " .. busyNames() .. " open; not a use")
      elseif recent then
        local char = ledgerChar()
        if char then logUse(char, d) end
      else
        note(d.n .. "x item " .. id .. " left the bags with no cast yet; waiting " .. CAST_AFTER .. "s for one")
        drops[#drops + 1] = d
      end
    end
  end
end

local function expectPurchase(id, n, copper, src)
  if not id then return end
  pending[#pending + 1] = { id = id, n = n or 1, c = copper, src = src, at = GetTime and GetTime() or 0 }
end

-- Gold went down: pay off the oldest pending purchases it covers.
local function moneyChanged(now)
  local money = safe(GetMoney)
  local before = lastMoney
  lastMoney = money
  if not money or not before or money >= before then return end
  local spent = before - money
  local char = ledgerChar()
  local kept = {}
  for _, p in ipairs(pending) do
    if now - p.at > PENDING_FOR then
      -- too old: the click never turned into a purchase
    elseif char and spent > 0 and (p.c == nil or p.c <= spent + p.n) then
      -- A commodity purchase only learns its total when the gold moves; a vendor's
      -- per-item rounding can be a copper off the stack price, so the drop wins.
      local cost = math.min(p.c or spent, spent)
      char.buys = char.buys or {}
      push(char.buys, { t = time(), id = p.id, n = p.n, c = cost, src = p.src }, BUYS_MAX)
      rememberItem(p.id)
      spent = spent - cost
    else
      kept[#kept + 1] = p
    end
  end
  pending = kept
end

local function hook(tbl, name, fn)
  if type(tbl) == "table" and type(tbl[name]) == "function" and type(hooksecurefunc) == "function" then
    pcall(hooksecurefunc, tbl, name, fn)
  end
end

local function signal()
  lastSignal = GetTime and GetTime() or 0
  castSeen(lastSignal)
end

local function hookLedger()
  local G = _G or {}
  -- Using an item from the bags (the cast event covers action-bar use).
  hook(G, "UseContainerItem", signal)
  if C_Container then hook(C_Container, "UseContainerItem", signal) end
  hook(G, "UseItemByName", signal)

  -- Vendor: the price shown is for `stack` items; buying `qty` costs that share of it.
  hook(G, "BuyMerchantItem", function(index, qty)
    local _, _, price, stack = safe(GetMerchantItemInfo, index)
    if price == nil and C_MerchantFrame and C_MerchantFrame.GetItemInfo then
      local info = safe(C_MerchantFrame.GetItemInfo, index)
      if type(info) == "table" then price, stack = info.price, info.stackCount end
    end
    local id = itemIdFromLink(safe(GetMerchantItemLink, index))
    if not id or not price or price <= 0 then return end
    qty = qty or 1
    stack = (stack and stack > 0) and stack or 1
    expectPurchase(id, qty, math.floor(price * qty / stack + 0.5), "vendor")
  end)

  -- Classic auction house: only a buyout is a purchase at the moment of the click.
  hook(G, "PlaceAuctionBid", function(list, index, bid)
    local ok, _, _, count, _, _, _, _, _, _, buyout, _, _, _, _, _, _, id = pcall(GetAuctionItemInfo, list, index)
    count, buyout, id = scrub(count), scrub(buyout), scrub(id)
    if not ok or not id or not buyout or buyout <= 0 or not bid or bid < buyout then return end
    expectPurchase(id, count or 1, bid, "ah")
  end)

  -- Modern auction house: single auctions by id, and commodities by item and quantity.
  if C_AuctionHouse then
    hook(C_AuctionHouse, "PlaceBid", function(auctionID, bid)
      local info = safe(C_AuctionHouse.GetAuctionInfoByID, auctionID)
      if type(info) ~= "table" or type(info.itemKey) ~= "table" then return end
      if not info.buyoutAmount or not bid or bid < info.buyoutAmount then return end
      expectPurchase(info.itemKey.itemID, info.quantity or 1, bid, "ah")
    end)
    hook(C_AuctionHouse, "ConfirmCommoditiesPurchase", function(id, qty)
      expectPurchase(id, qty or 1, nil, "ah")
    end)
  end
end

local BUSY_EVENTS = {
  MERCHANT_SHOW = { "merchant", true }, MERCHANT_CLOSED = { "merchant", false },
  MAIL_SHOW = { "mail", true }, MAIL_CLOSED = { "mail", false },
  BANKFRAME_OPENED = { "bank", true }, BANKFRAME_CLOSED = { "bank", false },
  TRADE_SHOW = { "trade", true }, TRADE_CLOSED = { "trade", false },
  AUCTION_HOUSE_SHOW = { "ah", true }, AUCTION_HOUSE_CLOSED = { "ah", false },
}

local LEDGER_EVENTS = { "BAG_UPDATE_DELAYED", "UNIT_SPELLCAST_SUCCEEDED", "PLAYER_INTERACTION_MANAGER_FRAME_HIDE" }

-- Returns true when the event was the ledger's, so the main handler stops there.
local function ledgerEvent(event, arg1)
  local now = GetTime and GetTime() or 0
  if event == "UNIT_SPELLCAST_SUCCEEDED" then
    if arg1 == "player" then signal() end
    return true
  end
  if event == "BAG_UPDATE_DELAYED" then
    bagsChanged(now)
    return true
  end
  local b = BUSY_EVENTS[event]
  if b then
    busy[b[1]] = b[2]
    return true
  end
  -- Newer clients close every vendor, mailbox, bank and auction window through
  -- this one event, and a missed close must not hide uses for the rest of the session.
  if event == "PLAYER_INTERACTION_MANAGER_FRAME_HIDE" then
    busy = {}
    return true
  end
  return false
end

-- What the ledger can see, for /psense ledger.
local function ledgerStatus()
  local char = ledgerChar() or {}
  local function has(name) return itemApi(name) and "yes" or "no" end
  local merchantInfo = (C_MerchantFrame and type(C_MerchantFrame.GetItemInfo) == "function" and "C_MerchantFrame")
    or (type(GetMerchantItemInfo) == "function" and "global") or "none"
  local counted = 0
  for _ in pairs(bagCounts or {}) do counted = counted + 1 end
  local busyNow = busyNames()
  return {
    string.format("%d purchases, %d uses recorded for this character", #(char.buys or {}), #(char.uses or {})),
    string.format("item info: GetItemInfo %s, GetItemInfoInstant %s; merchant info: %s",
      has("GetItemInfo"), has("GetItemInfoInstant"), merchantInfo),
    string.format("bags: %s consumable kinds counted; windows open: %s; last cast %.0fs ago",
      bagCounts and tostring(counted) or "not counted yet", busyNow ~= "" and busyNow or "none",
      (GetTime and GetTime() or 0) - lastSignal),
    "trace " .. (trace and "on" or "off") .. " (/psense ledger trace)",
  }
end

-- ------------------------------------------------------------------ events ---

-- ---------------------------------------------------------- combat logging ---

-- Combat logging is the app's input, so it is held on, not merely switched on
-- at login: addons that log "only in instances" turn it OFF on every zone
-- change, and the client forgets it on its own after a crash. A check every
-- couple of seconds is one function call, and it catches all of those.
--
-- The player outranks the hold. /combatlog off sets DB.logPaused, which
-- survives a /reload (a raid is not interrupted by one) and is cleared at the
-- next login. Splitting a file never needs logging off: /psense newlog closes
-- the file and opens a new one. The reopen waits REOPEN_DELAY because log file
-- names carry the time to the second, and the same name would not be a new file.
local LOG_CHECK = 2
local REOPEN_DELAY = 1.5
local logNextCheck = 0
local logReopenAt = nil
local logReenabled = 0
local logWarned = false

local function say(msg)
  if DEFAULT_CHAT_FRAME then DEFAULT_CHAT_FRAME:AddMessage("|cff8080ffPortalStone|r " .. msg) end
end

local function addonLoaded(name)
  if C_AddOns and C_AddOns.IsAddOnLoaded then return safe(C_AddOns.IsAddOnLoaded, name) end
  return safe(IsAddOnLoaded, name)
end

local function logging()
  return safe(LoggingCombat) and true or false
end

local function holdCombatLog(now)
  if type(LoggingCombat) ~= "function" then return end
  -- A durable opt-out (/psense log off): stop forcing logging entirely until the player resumes.
  -- Distinct from logPaused, which is the client's own /combatlog pause and lasts only the session.
  if DB.logDisabled then return end
  if logReopenAt then
    if now < logReopenAt then return end
    logReopenAt = nil
    logNextCheck = now + LOG_CHECK
    safe(LoggingCombat, true)
    say("new combat log file started.")
    return
  end
  if now < logNextCheck then return end
  logNextCheck = now + LOG_CHECK
  if DB.logPaused or logging() then return end
  -- Advanced logging adds the unit fields (health, position, item level) the
  -- parser reads; without it the log is thinner but still usable.
  if GetCVar and SetCVar and safe(GetCVar, "advancedCombatLogging") == "0" then
    safe(SetCVar, "advancedCombatLogging", "1")
  end
  safe(LoggingCombat, true)
  logReenabled = logReenabled + 1
  if logReenabled == 1 then
    say("combat logging on (Logs\\WoWCombatLog-*.txt).")
  elseif not logWarned then
    -- Turned off again after we turned it on, and not by the player: something
    -- is fighting us, and every off/on starts a new log file. Name the usual
    -- suspect once.
    logWarned = true
    say("another addon turned combat logging off; it is back on."
      .. (addonLoaded("AutoCombatLogger")
        and " AutoCombatLogger only logs in instances and will keep doing this: disable it, PortalStone covers it."
        or ""))
  end
end

-- Runs after the client's own /combatlog handler has toggled logging, so the
-- state it reads is the one the player chose.
local function afterCombatLogCommand()
  if logging() then
    -- The player turned logging on by hand: any durable opt-out is clearly no longer wanted.
    DB.logDisabled = nil
    if DB.logPaused then
      DB.logPaused = nil
      say("combat logging back on; PortalStone will keep it on again.")
    end
    return
  end
  logReopenAt = nil
  DB.logPaused = true
  say("combat logging stays off until you type /combatlog again or next log in;"
    .. " nothing until then reaches the app. /psense newlog starts a new file without stopping.")
end

-- Hooking the command, not LoggingCombat itself, is what tells the player
-- apart from an addon: both end in the same LoggingCombat(false).
local function hookCombatLogCommand()
  if not (SlashCmdList and type(SlashCmdList.COMBATLOG) == "function" and type(hooksecurefunc) == "function") then
    return
  end
  if not pcall(hooksecurefunc, SlashCmdList, "COMBATLOG", afterCombatLogCommand) then return end
  -- The chat box caches handlers by command text once a command has been
  -- typed; point any cached entry at the hooked handler.
  if type(hash_SlashCmdList) == "table" then
    for i = 1, 9 do
      local cmd = _G["SLASH_COMBATLOG" .. i]
      if type(cmd) ~= "string" then break end
      local key = string.upper(cmd)
      if hash_SlashCmdList[key] then hash_SlashCmdList[key] = SlashCmdList.COMBATLOG end
    end
  end
end

-- Close the current file and open a new one in a moment, without a stretch
-- the app misses beyond that moment. Also how a paused player resumes.
local function newCombatLog()
  if type(LoggingCombat) ~= "function" then
    say("this client has no combat log API.")
    return
  end
  DB.logPaused = nil
  if logging() then safe(LoggingCombat, false) end
  logReopenAt = (GetTime and GetTime() or 0) + REOPEN_DELAY
end

local frame = CreateFrame("Frame", ADDON .. "Frame")
local pendingReason = nil
local nextAllowed = 0

-- Coalesce: a burst of talent/equipment events is one write, and never inside
-- combat, where the client's own state is not settled and the write is useless.
local function want(reason, delay)
  pendingReason = reason
  local at = (GetTime and GetTime() or 0) + (delay or 1)
  if at > nextAllowed then nextAllowed = at end
end

frame:RegisterEvent("ADDON_LOADED")
frame:RegisterEvent("PLAYER_ENTERING_WORLD")
frame:RegisterEvent("PLAYER_LEVEL_UP")
frame:RegisterEvent("PLAYER_TALENT_UPDATE")
frame:RegisterEvent("CHARACTER_POINTS_CHANGED")
frame:RegisterEvent("PLAYER_EQUIPMENT_CHANGED")
frame:RegisterEvent("PLAYER_SPECIALIZATION_CHANGED") -- retail; harmless elsewhere
frame:RegisterEvent("TIME_PLAYED_MSG")
frame:RegisterEvent("PLAYER_MONEY")
frame:RegisterEvent("ZONE_CHANGED_NEW_AREA")
frame:RegisterEvent("ZONE_CHANGED")
frame:RegisterEvent("ZONE_CHANGED_INDOORS")
-- Newer clients refuse an event name they do not know, so these are tried.
pcall(frame.RegisterEvent, frame, "TRAIT_CONFIG_UPDATED") -- talents on WoW Forever
pcall(frame.RegisterEvent, frame, "SKILL_LINES_CHANGED") -- professions, which load late
-- The ledger: purchases and consumable use.
for _, e in ipairs(LEDGER_EVENTS) do pcall(frame.RegisterEvent, frame, e) end
for e in pairs(BUSY_EVENTS) do pcall(frame.RegisterEvent, frame, e) end

frame:SetScript("OnEvent", function(_, event, arg1, arg2)
  -- Event payloads can be secret too (a unit token or spell id in a battleground).
  arg1, arg2 = scrub(arg1), scrub(arg2)
  if event == "ADDON_LOADED" then
    if arg1 ~= ADDON then return end
    -- The saved table has replaced the placeholder global by now (or, on a
    -- first run, there was none and the placeholder stands). Without this
    -- rebind every write lands in the placeholder and the file never changes.
    PortalStoneDB = PortalStoneDB or DB
    DB = PortalStoneDB
    DB.schema = SCHEMA
    DB.chars = DB.chars or {}
    hookCombatLogCommand()
    hookLedger()
    want("load", 2)
    return
  end
  if ledgerEvent(event, arg1) then return end
  if event == "PLAYER_ENTERING_WORLD" then
    -- The ledger's baselines: what is in the bags, and the gold on hand.
    pcall(function() bagCounts = countBags() end)
    lastMoney = safe(GetMoney)
    -- A loading screen closes every window, whether or not its close event came.
    busy = {}
  end
  if event == "PLAYER_ENTERING_WORLD" and arg1 then
    -- isInitialLogin: a pause from /combatlog lasts a session, not forever.
    DB.logPaused = nil
  end
  if event == "TIME_PLAYED_MSG" then
    local key = charKey()
    local char = key and DB.chars[key]
    if char and arg1 then
      char.played = { total = arg1, level = arg2 }
    end
    -- Our ask: put the chat frames back once this reply has gone past them.
    if mutedFrames then unmuteAt = 0 end
    -- This reply arrives a moment after a snapshot: a second chance at a zone
    -- that was still loading, for a player who then stands still.
    recordZone()
    return
  end
  if event == "ZONE_CHANGED_NEW_AREA" or event == "ZONE_CHANGED" or event == "ZONE_CHANGED_INDOORS" then
    recordZone()
    return
  end
  if event == "PLAYER_MONEY" then
    moneyChanged(GetTime and GetTime() or 0)
    -- Before the first snapshot there is no entry yet: ask for one.
    if not recordMoney() then want("money", 1) end
    return
  end
  if event == "PLAYER_LEVEL_UP" then
    want("level", 1)
    return
  end
  if
    event == "PLAYER_TALENT_UPDATE"
    or event == "CHARACTER_POINTS_CHANGED"
    or event == "PLAYER_SPECIALIZATION_CHANGED"
    or event == "TRAIT_CONFIG_UPDATED"
  then
    -- A talent event is the one that matters for spec history: write promptly.
    want("talent", 0.5)
    return
  end
  if event == "PLAYER_EQUIPMENT_CHANGED" then
    want("equipment", 3)
    return
  end
  want("zone", 1)
end)

-- A snapshot that fails will usually fail the same way on every tick after it:
-- say so once per session, not once per tick.
local reported = {}
local function reportFailure(err)
  local msg = secret(err) and "an unreadable (secret) value" or tostring(err)
  if reported[msg] or not DEFAULT_CHAT_FRAME then return end
  reported[msg] = true
  DEFAULT_CHAT_FRAME:AddMessage("|cffff8080PortalStone|r sensor failed: " .. msg)
end

frame:SetScript("OnUpdate", function()
  local now = (GetTime and GetTime() or 0)
  holdCombatLog(now)
  if unmuteAt and now >= unmuteAt then unmuteChatPlayed() end
  if not pendingReason then return end
  if now < nextAllowed then return end
  if InCombatLockdown and InCombatLockdown() then
    nextAllowed = now + 2
    return
  end
  local reason = pendingReason
  pendingReason = nil
  local ok, err = pcall(snapshot, reason or "tick")
  if not ok then reportFailure(err) end
end)

-- ----------------------------------------------------------------- commands ---

SLASH_PORTALSTONESENSE1 = "/psense"
SlashCmdList["PORTALSTONESENSE"] = function(msg)
  msg = string.lower(trim(msg) or "")
  if msg == "newlog" then
    newCombatLog()
    return
  end
  -- Durable logging opt-out, for running a session (or several) with logging fully off.
  if msg == "log off" then
    DB.logDisabled = true
    logReopenAt = nil
    if logging() then safe(LoggingCombat, false) end
    say("combat logging disabled; it will stay off through /reload and login. /psense log on to resume.")
    return
  end
  if msg == "log on" then
    DB.logDisabled = nil
    say("combat logging re-enabled; PortalStone will keep it on and start a fresh file.")
    return
  end
  if msg == "log" then
    say(
      "combat logging: "
        .. (DB.logDisabled and "disabled (/psense log on to resume)"
          or logging() and "on"
          or DB.logPaused and "off (paused by /combatlog)"
          or "off (turning it back on)")
    )
    return
  end
  if msg == "ledger" or msg == "ledger trace" then
    if msg == "ledger trace" then trace = not trace end
    for _, line in ipairs(ledgerStatus()) do say(line) end
    return
  end
  if msg == "write" then
    local ok, err = pcall(snapshot, "manual")
    if DEFAULT_CHAT_FRAME then
      DEFAULT_CHAT_FRAME:AddMessage(
        ok and "|cff8080ffPortalStone|r snapshot written; it lands in SavedVariables on /reload or logout."
          or ("|cffff8080PortalStone|r failed: " .. tostring(err))
      )
    end
    return
  end
  if type(LoggingCombat) == "function" then
    say("combat log " .. (logging() and "on" or DB.logPaused and "off (paused by /combatlog)" or "off (turning it back on)"))
  end
  local char = DB.chars[charKey() or ""]
  if not char or not DEFAULT_CHAT_FRAME then return end
  local spec = char.spec or {}
  DEFAULT_CHAT_FRAME:AddMessage(
    string.format(
      "|cff8080ffPortalStone|r %s · %s%s · ilvl %s · %s",
      tostring(char.meta and char.meta.level or "?"),
      tostring(spec.name or "no spec"),
      spec.build and (" (" .. spec.build .. ")") or "",
      tostring(char.gear and char.gear.ilvl or "?"),
      tostring(char.meta and char.meta.zone or "?")
    )
  )
  DEFAULT_CHAT_FRAME:AddMessage("|cff8080ffPortalStone|r /psense write forces a snapshot; /psense newlog starts a new combat log file; /psense log off stops forcing logging.")
end
