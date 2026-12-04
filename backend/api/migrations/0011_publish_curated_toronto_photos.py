"""Publish reviewed historical context with the metadata catalog."""
import json
from pathlib import Path

from django.db import migrations


def publish_catalog(apps, schema_editor):
    photo = apps.get_model("api", "HistoricalPhoto")
    rows = json.loads((Path(__file__).resolve().parents[1] / "data" / "toronto_historical_photos.json").read_text(encoding="utf-8"))
    photos = photo.objects.using(schema_editor.connection.alias)
    for row in rows:
        if row.get("context", {}).get("category"):
            photos.update_or_create(pk=row["id"], defaults=row)


class Migration(migrations.Migration):
    dependencies = [("api", "0010_historical_photo_context")]
    operations = [migrations.RunPython(publish_catalog, migrations.RunPython.noop)]
