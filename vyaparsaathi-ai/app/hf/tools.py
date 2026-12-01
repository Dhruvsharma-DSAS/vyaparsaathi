"""Read-only tools the chat may call. Arguments are validated; every call needs a signed-in user."""

import json
from typing import Literal

from pydantic import BaseModel, Field, ValidationError

from app.hf import knowledge

with open(knowledge.DATA / "business_templates.json", encoding="utf-8") as _handle:
    TEMPLATES = {item["id"]: item for item in json.load(_handle)}


class ProductSearchArgs(BaseModel):
    query: str = Field(min_length=1, max_length=120)
    limit: int = Field(default=3, ge=1, le=5)


class InventoryLookupArgs(BaseModel):
    business_id: Literal[tuple(TEMPLATES)]  # type: ignore[valid-type]
    daily_units: int = Field(default=50, ge=1, le=2000)


def product_search(args: ProductSearchArgs, user_id: str) -> dict:
    return {"results": knowledge.search(args.query, user_id, limit=args.limit, kinds={"product"})}


def inventory_lookup(args: InventoryLookupArgs, user_id: str) -> dict:
    """Raw-material stock needed per day for a business, from the template's sample prices."""
    item = TEMPLATES[args.business_id]
    lines = []
    for part in item.get("recipe", []):
        grams = float(part.get("weight_g") or 0)
        if part.get("retail_price_per_kg") is not None:
            price_per_kg = float(part["retail_price_per_kg"])
        elif part.get("mandi_price_per_quintal") is not None:
            price_per_kg = float(part["mandi_price_per_quintal"]) / 100
        else:
            price_per_kg = None
        if grams and price_per_kg is not None:
            kg = grams * args.daily_units / 1000
            lines.append({"item": part["name"], "per_day": f"{kg:.1f} kg", "cost_per_day": round(kg * price_per_kg)})
        elif part.get("fixed_cost") is not None:
            lines.append({"item": part["name"], "per_day": f"{args.daily_units} units", "cost_per_day": round(float(part["fixed_cost"]) * args.daily_units)})
    return {
        "business": item["name"],
        "daily_units": args.daily_units,
        "stock_needed": lines,
        "total_cost_per_day": sum(line["cost_per_day"] for line in lines),
        "note": "Planning estimate from sample prices, not live shop stock. Check today's local prices.",
    }


TOOLS = {
    "product_search": (ProductSearchArgs, product_search, "Search VyaparSaathi's business catalog (carts, home businesses, shops) by name or need."),
    "inventory_lookup": (InventoryLookupArgs, inventory_lookup, "Raw-material stock and cost needed per day for one catalog business."),
}


def tool_specs() -> list[dict]:
    """OpenAI-style tool definitions for tool-calling models."""
    return [
        {"type": "function", "function": {"name": name, "description": description, "parameters": model.model_json_schema()}}
        for name, (model, _, description) in TOOLS.items()
    ]


class ToolError(Exception):
    pass


def run_tool(name: str, raw_arguments, user_id: str | None) -> dict:
    """Validate and run one tool. Raises ToolError for unknown tools, bad arguments or no user."""
    if not user_id:
        raise ToolError("signed_out")
    if name not in TOOLS:
        raise ToolError(f"unknown tool {name!r}")
    model, function, _ = TOOLS[name]
    try:
        arguments = json.loads(raw_arguments) if isinstance(raw_arguments, str) else (raw_arguments or {})
        args = model.model_validate(arguments)
    except (ValueError, ValidationError) as error:
        raise ToolError(f"invalid arguments for {name}: {str(error)[:200]}") from error
    return function(args, user_id)


def match_business(text: str) -> str | None:
    """Pick the catalog business a message talks about (used when the model cannot call tools)."""
    hits = knowledge.search(text, None, limit=1, kinds={"product"})
    return hits[0]["id"].split(":", 1)[1] if hits else None
