"""Build the TEK starter dataset from public regional OpenStreetMap PBF extracts."""
import argparse
import json
import re
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit

import osmium

GENERIC = re.compile(
    r"^(?:склад(?:ы)?|офис|ангар|завод|оптовая база|логистический центр|"
    r"транспортная компания|производство|factory|warehouse)(?:\s*(?:№\s*)?\d+)?$",
    re.IGNORECASE,
)
FREIGHT_OFFICES = {"logistics", "freight_forwarder", "transport"}
MATERIAL_SHOPS = {"building_materials", "trade"}
PRODUCTION_TAGS = {"factory", "manufacturing"}
FURNITURE_CRAFTS = {"furniture", "furniture_maker", "cabinet_maker"}


def clean(value):
    return " ".join(unicodedata.normalize("NFC", value or "").split()).strip()


def classify(tags):
    if tags.get("office") in FREIGHT_OFFICES or tags.get("company") in FREIGHT_OFFICES:
        return "carriers", None, "Транспортная или логистическая организация по классификации OpenStreetMap."
    if tags.get("shop") == "wholesale":
        return "customers", "wholesale", "Оптовый поставщик по классификации OpenStreetMap."
    if tags.get("shop") in MATERIAL_SHOPS and tags.get("trade") in {"building_materials", "building_supplies", "construction"}:
        return "customers", "building", "Поставщик строительных материалов по классификации OpenStreetMap."
    if tags.get("craft") in FURNITURE_CRAFTS:
        return "customers", "furniture", "Мебельное производство по классификации OpenStreetMap."
    if tags.get("man_made") == "works" or tags.get("industrial") in PRODUCTION_TAGS:
        return "customers", "manufacturing", "Производственная площадка по классификации OpenStreetMap."
    return None


def record(element, object_type, region):
    tags = element.tags
    selection = classify(tags)
    if not selection or tags.get("disused") == "yes" or tags.get("abandoned") == "yes":
        return None
    name = clean(tags.get("operator") or tags.get("official_name") or tags.get("name"))
    if len(name) < 3 or GENERIC.fullmatch(name):
        return None
    if not any(char.isalpha() for char in name) or name.startswith(("Физическое лицо", "+7")):
        return None
    kind, industry, note = selection
    url = f"https://www.openstreetmap.org/{object_type}/{element.id}"
    data = {
        "name": name[:200],
        "region": region,
        "city": clean(tags.get("addr:city") or tags.get("addr:place") or ("Москва" if region == "Москва" else "")),
        "address": ", ".join(filter(None, [clean(tags.get("addr:street")), clean(tags.get("addr:housenumber"))])),
        "notes": f"{note} Проверьте юридическое лицо и актуальность перед обращением.",
    }
    website = clean(tags.get("contact:website") or tags.get("website"))
    if website.startswith(("http://", "https://")):
        try:
            parsed = urlsplit(website)
            if parsed.hostname and not parsed.username and not parsed.password:
                data["website"] = website
        except ValueError:
            pass
    if industry is not None:
        data["industry"] = industry
    return {"kind": kind, "id": f"{object_type}/{element.id}", "url": url,
            "data": {key: value for key, value in data.items() if value}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--moscow", type=Path, required=True)
    parser.add_argument("--oblast", type=Path, required=True)
    parser.add_argument("--date", required=True, help="Date of the regional extracts (YYYY-MM-DD)")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    items = {}
    selected = [
        *((key, tag) for key in ("office", "company") for tag in FREIGHT_OFFICES),
        *(("shop", tag) for tag in MATERIAL_SHOPS | {"wholesale"}),
        *(("craft", tag) for tag in FURNITURE_CRAFTS),
        *(("industrial", tag) for tag in PRODUCTION_TAGS),
        ("man_made", "works"),
    ]
    for region, path in (("Москва", args.moscow), ("Московская область", args.oblast)):
        for element in osmium.FileProcessor(path).with_filter(osmium.filter.TagFilter(*selected)):
            row = record(element, {"n": "node", "w": "way", "r": "relation"}[element.type_str()], region)
            if row is not None:
                items.setdefault(row["id"], row)

    rows = sorted(items.values(), key=lambda row: (row["kind"], row["data"]["name"].casefold(), row["id"]))
    args.output.write_text(
        json.dumps({"date": args.date, "attribution": "© OpenStreetMap contributors",
                    "license": "https://opendatacommons.org/licenses/odbl/1-0/", "rows": rows},
                   ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print({kind: sum(row["kind"] == kind for row in rows) for kind in ("customers", "carriers")})


if __name__ == "__main__":
    main()
