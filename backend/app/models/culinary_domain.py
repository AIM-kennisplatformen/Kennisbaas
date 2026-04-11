from typing import ClassVar

from type_bridge import Integer, String, TypeFlags

from app.models.graph_base import Concept, DisplayMeta


# ── Domain-specific Attributes ───────────────────────────────────


class ChefBirthYear(Integer):
    pass


class ChefBirthPlace(String):
    pass


class ChefSpecialty(String):
    pass


class ChefActiveYears(String):
    pass


class ChefSignatureStyle(String):
    pass


class ChefAwards(String):
    pass


class ChefImageUrl(String):
    pass


class RestaurantOpenedYear(Integer):
    pass


class RestaurantLocation(String):
    pass


class RestaurantStatus(String):
    options = ["open", "closed", "renovating", "seasonal"]


class RestaurantSeatingCapacity(Integer):
    pass


class RestaurantPriceRange(String):
    options = ["$", "$$", "$$$", "$$$$"]


class RestaurantServiceStyle(String):
    pass


class RestaurantImageUrl(String):
    pass


class CuisineParentCuisine(String):
    pass


class CuisineOriginRegion(String):
    pass


class CuisineEmergedPeriod(String):
    pass


class CuisineCoreIngredients(String):
    pass


class CuisineHallmarkDishes(String):
    pass


class CuisineFlavorProfile(String):
    pass


class TechniqueCategory(String):
    pass


class TechniqueDifficulty(String):
    options = ["beginner", "intermediate", "advanced", "expert"]


class TechniqueTypicalDuration(String):
    pass


class TechniqueEquipmentNeeded(String):
    pass


class TechniqueBestFor(String):
    pass


class TechniqueOriginContext(String):
    pass


class DishIntroducedYear(Integer):
    pass


class DishCourse(String):
    pass


class DishMainIngredients(String):
    pass


class DishServingTemperature(String):
    pass


class DishPreparationTime(Integer):
    pass


class DishDifficulty(String):
    options = ["beginner", "intermediate", "advanced", "expert"]


class DishImageUrl(String):
    pass


# ── Concrete Entity Types ────────────────────────────────────────


class Chef(Concept):
    flags = TypeFlags(name="chef")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="🧑‍🍳", color="#B5705A", bg_color="#FAF0EB"
    )

    form_attributes: ClassVar[list[str]] = [
        "birth_year",
        "birth_place",
        "specialty",
        "active_years",
        "signature_style",
        "awards",
    ]
    needed_attributes: ClassVar[list[str]] = ["birth_year", "birth_place"]

    birth_year: ChefBirthYear | None = None
    birth_place: ChefBirthPlace | None = None
    specialty: ChefSpecialty | None = None
    active_years: ChefActiveYears | None = None
    signature_style: ChefSignatureStyle | None = None
    awards: ChefAwards | None = None
    image_url: ChefImageUrl | None = None


class Restaurant(Concept):
    flags = TypeFlags(name="restaurant")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="🍽️", color="#6889A0", bg_color="#EEF3F7"
    )

    form_attributes: ClassVar[list[str]] = [
        "opened_year",
        "location",
        "status",
        "seating_capacity",
        "price_range",
        "service_style",
    ]
    needed_attributes: ClassVar[list[str]] = ["opened_year", "location"]

    opened_year: RestaurantOpenedYear | None = None
    location: RestaurantLocation | None = None
    status: RestaurantStatus | None = None
    seating_capacity: RestaurantSeatingCapacity | None = None
    price_range: RestaurantPriceRange | None = None
    service_style: RestaurantServiceStyle | None = None
    image_url: RestaurantImageUrl | None = None


class Cuisine(Concept):
    flags = TypeFlags(name="cuisine")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="🌍", color="#6D9972", bg_color="#EFF5F0"
    )

    form_attributes: ClassVar[list[str]] = [
        "parent_cuisine",
        "origin_region",
        "emerged_period",
        "core_ingredients",
        "hallmark_dishes",
        "flavor_profile",
    ]
    needed_attributes: ClassVar[list[str]] = ["origin_region", "emerged_period"]

    parent_cuisine: CuisineParentCuisine | None = None
    origin_region: CuisineOriginRegion | None = None
    emerged_period: CuisineEmergedPeriod | None = None
    core_ingredients: CuisineCoreIngredients | None = None
    hallmark_dishes: CuisineHallmarkDishes | None = None
    flavor_profile: CuisineFlavorProfile | None = None


class Technique(Concept):
    flags = TypeFlags(name="technique")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="🔪", color="#907AA8", bg_color="#F3EFF7"
    )

    form_attributes: ClassVar[list[str]] = [
        "category",
        "difficulty",
        "typical_duration",
        "equipment_needed",
        "best_for",
        "origin_context",
    ]
    needed_attributes: ClassVar[list[str]] = ["category"]

    category: TechniqueCategory | None = None
    difficulty: TechniqueDifficulty | None = None
    typical_duration: TechniqueTypicalDuration | None = None
    equipment_needed: TechniqueEquipmentNeeded | None = None
    best_for: TechniqueBestFor | None = None
    origin_context: TechniqueOriginContext | None = None


class Dish(Concept):
    flags = TypeFlags(name="dish")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="🍲", color="#C0874E", bg_color="#FBF3EB"
    )

    form_attributes: ClassVar[list[str]] = [
        "introduced_year",
        "course",
        "main_ingredients",
        "serving_temperature",
        "preparation_time",
        "difficulty",
    ]
    needed_attributes: ClassVar[list[str]] = ["introduced_year"]

    introduced_year: DishIntroducedYear | None = None
    course: DishCourse | None = None
    main_ingredients: DishMainIngredients | None = None
    serving_temperature: DishServingTemperature | None = None
    preparation_time: DishPreparationTime | None = None
    difficulty: DishDifficulty | None = None
    image_url: DishImageUrl | None = None
