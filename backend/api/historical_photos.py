"""Query the local photo catalog without contacting upstream archives."""
from datetime import date
from decimal import Decimal, InvalidOperation

from django.http import JsonResponse
from django.views.decorators.http import require_GET

from .models import HistoricalPhoto

FIRST_DATE = date(2000, 1, 1)
LAST_DATE = date(2026, 12, 31)
TORONTO_EXTENT = tuple(map(Decimal, ("-79.65", "43.57", "-79.11", "43.86")))


# Reviewed photos of vehicles, portraits, events, wildlife, and aerial coverage
# whose subject is outside the place-focused pin catalog, plus a conflicting date.
EXCLUDED_PHOTO_IDS = frozenset(f"commons-{page_id}" for page_id in (
    80870502,  # Midnight on January 1, 2000 is uncorroborated by the source description.
    25159539, 11235527, 9630031, 79558416, 79558417, 79558418, 32774513, 25908568, 8652207,
    2882867, 2907331, 2907366, 37166300, 66406666, 37166122, 11009301, 30478141,
    15520932, 18303197, 48250906, 48250928, 48250917, 48250950, 33584134, 25011869,
    33976858, 68514770, 41544456, 47327725, 51102101, 62701446, 62701449, 67468023,
    67468666, 67468742, 67468746, 69491189, 69491254, 69491543, 77403296, 77403311,
    77404001, 79233469, 79233495, 79233728, 113927844, 145934212,
))


@require_GET
def historical_photos(request):
    try:
        start = date.fromisoformat(request.GET["from"])
        end = date.fromisoformat(request.GET["to"])
        west, south, east, north = map(Decimal, request.GET["bbox"].split(","))
        if not all(n.is_finite() for n in (west, south, east, north)):
            raise ValueError
        if not (FIRST_DATE <= start <= end <= LAST_DATE and -180 <= west <= east <= 180 and -90 <= south <= north <= 90):
            raise ValueError
    except (KeyError, ValueError, InvalidOperation):
        return JsonResponse({"error": "Provide a Toronto viewport and an ordered date range within 2000–2026."}, status=400)

    city_west, city_south, city_east, city_north = TORONTO_EXTENT
    rows = HistoricalPhoto.objects.filter(
        context__has_key="category",
        captured_from__gte=FIRST_DATE, captured_from__lte=end, captured_to__gte=start,
        longitude__gte=max(west, city_west), longitude__lte=min(east, city_east),
        latitude__gte=max(south, city_south), latitude__lte=min(north, city_north),
    ).exclude(id__in=EXCLUDED_PHOTO_IDS).order_by("captured_from", "id")
    return JsonResponse({"photos": [{
        "id": photo.id,
        "title": photo.title,
        "description": photo.description,
        "dateRange": [photo.captured_from.isoformat(), photo.captured_to.isoformat()],
        "coordinates": [float(photo.longitude), float(photo.latitude)],
        "image": photo.image_url,
        "thumbnail": photo.thumbnail_url,
        "source": photo.source_url,
        "provider": photo.provider,
        "credit": photo.attribution,
        "licence": photo.licence,
        "licenceUrl": photo.licence_url,
        "context": photo.context,
    } for photo in rows]})
