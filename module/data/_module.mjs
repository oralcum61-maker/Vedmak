import { CharacterData } from "./actor/character.mjs";
import { MonsterData } from "./actor/monster.mjs";
import { LootData } from "./actor/loot.mjs";
import { SettlementData } from "./actor/settlement.mjs";
import { UnitData } from "./actor/unit.mjs";
import { BuildingActorData } from "./actor/building.mjs";
import { EstateData } from "./actor/estate.mjs";
import { WeaponData, ArmorData, GearData, SpellData, ProfessionData, RaceData, CritWoundData, ComponentData, RecipeData,
  AlchemicalData, EnhancementData, TechniqueData } from "./item/items.mjs";
import { BuildingData } from "./item/building.mjs";
import { ResourceData } from "./item/resource.mjs";

export const ACTOR_MODELS = {
  character: CharacterData,
  monster: MonsterData,
  loot: LootData,
  settlement: SettlementData,
  unit: UnitData,
  building: BuildingActorData,
  estate: EstateData
};

export const ITEM_MODELS = {
  weapon: WeaponData,
  armor: ArmorData,
  gear: GearData,
  spell: SpellData,
  profession: ProfessionData,
  race: RaceData,
  critWound: CritWoundData,
  component: ComponentData,
  recipe: RecipeData,
  alchemical: AlchemicalData,
  enhancement: EnhancementData,
  building: BuildingData,
  resource: ResourceData,
  technique: TechniqueData
};
