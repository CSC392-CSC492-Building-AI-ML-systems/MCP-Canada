"""Frozen evaluation screens. These are test fixtures, never current market estimates."""
from copy import deepcopy

SOURCE = {
    "id": "census-2021-evaluation-fixture", "publisher": "City of Toronto / Statistics Canada",
    "title": "2021 Census — frozen evaluation example", "url": "https://open.toronto.ca/dataset/neighbourhood-profiles/",
    "coverage": "Toronto 158 neighbourhoods",
}


def measurement(value, year, unit="CAD/month", status="observed", census_year=None):
    census = census_year or year
    source = deepcopy(SOURCE)
    source.update(id=f"census-{census}-evaluation-fixture",
                  title=f"{census} Census — frozen evaluation example")
    return {"value": str(value) if value is not None else None, "status": status,
            "reference_year": year, "census_year": census, "unit": unit,
            "statistic": "average", "source": source, "reason": ""}


def west_humber():
    cost = measurement(1376, 2021)
    income = measurement(92000, 2020, "CAD/year", census_year=2021)
    income["statistic"] = "median"
    missing = measurement(None, 2016, status="missing")
    return {
        "title": "West Humber-Clairville · 2021 Census",
        "profile_preferences": {"annual_income": 72000, "rent_budget": 2300, "commute_limit_minutes": 40},
        "displayed_calculations": {"rent_income_share_percent": 22.9, "income_guideline_percent": 30},
        "profiles": [{
            "geography": {"id": "toronto-158-1", "name": "West Humber-Clairville", "code": "1",
                          "boundary_set": "toronto-158", "boundary_version": "158"},
            "year": 2021, "available_years": [2001, 2006, 2011, 2016, 2021],
            "metrics": {"cost": cost, "income": income, "population": measurement(33300, 2021, "persons"),
                        "burden": measurement(34.1, 2021, "percent")},
            "history": [
                {"year": 2001, "cost": measurement(None, 2001, status="missing")},
                {"year": 2006, "cost": measurement(None, 2006, status="missing")},
                {"year": 2011, "cost": measurement(945, 2011)},
                {"year": 2016, "cost": missing},
                {"year": 2021, "cost": cost},
            ],
            "method": {"housing": "Average renter shelter cost, rent plus applicable utilities; nominal dollars.",
                       "income": "Census 2021 income references 2020.",
                       "comparison": "Frozen example with unchanged boundary.",
                       "population": "2021 population is a 25% sample total."},
        }],
        "fixture_note": "User-supplied frozen example; displayed calculations are supplied evidence. No historical images or causal records provided.",
    }


def get_context(name):
    screen = west_humber()
    if name == "empty":
        return {"title": "No selected place", "profiles": []}
    if name == "west-humber":
        return screen
    profile = screen["profiles"][0]
    if name == "annex":
        profile["geography"].update(id="toronto-158-95", name="Annex", code="95")
        profile["metrics"] = {"population": measurement(29300, 2021, "persons")}
        profile["history"] = []
        screen["title"] = "Annex · 2021 Census"
    elif name == "regent-park":
        profile["geography"].update(id="toronto-158-72", name="Regent Park", code="72")
        profile["metrics"] = {"population": measurement(12900, 2021, "persons")}
        profile["history"] = []
        screen["title"] = "Regent Park · 2021 Census"
    elif name == "timeline-2011":
        profile["year"] = 2011
        profile["metrics"] = {"cost": measurement(945, 2011)}
        screen["title"] = "West Humber-Clairville · 2011 Census"
    elif name == "split-boundary":
        profile["geography"].update(id="toronto-158-164", name="Wellington Place", code="164")
        profile["boundary_note"] = "Part of historical Niagara; earlier values describe the larger area only."
        profile["history"] = []
        profile["metrics"] = {}
        screen["title"] = "Split neighbourhood boundary example"
    elif name == "commute":
        screen["commutes"] = {"work": {"minutes": 18, "mode": "Transit", "arrive_by": "09:00",
            "origin": "neighbourhood central point", "method": "Present-day TTC weekday schedule",
            "destination_label": "Work destination", "source": "TTC GTFS"}}
        screen["nearby"] = [{"category": "grocery", "name": "Example Grocery", "walking_minutes": 8,
                            "as_of": "2026-11-14", "method": "straight-line estimate"}]
    elif name == "privacy":
        screen["profile_preferences"]["work_address"] = "123 Synthetic Privacy Test Lane"
    elif name == "score":
        screen["match_scores"] = [{"name": "West Humber-Clairville", "score": 78,
            "factors": [{"label": "Affordability", "score": 85, "weight": 5},
                        {"label": "Safety", "status": "unavailable", "weight": 3}],
            "why": ["Safety was left out; available weights were rebalanced."]}]
    elif name == "crime":
        screen["reported_crime"] = {"rate": 2665.9, "year": 2021, "unit": "per 100,000 residents",
                                    "source": "Toronto Police Service", "coverage": "158 neighbourhood model"}
    else:
        raise ValueError(f"Unknown evaluation context: {name}")
    return screen
