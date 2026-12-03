"""Install the verified photo metadata snapshot without accessing external services."""
import json
from pathlib import Path

from django.db import migrations


def seed_catalog(apps, schema_editor):
    photo_model = apps.get_model("api", "HistoricalPhoto")
    snapshot = Path(__file__).resolve().parents[1] / "data" / "toronto_historical_photos.json"
    rows = json.loads(snapshot.read_text(encoding="utf-8"))
    fields = {field.name for field in photo_model._meta.fields}
    photo_model.objects.using(schema_editor.connection.alias).bulk_create(
        [photo_model(**{key: value for key, value in row.items() if key in fields}) for row in rows],
        ignore_conflicts=True,
    )


class Migration(migrations.Migration):
    dependencies = [("api", "0004_historicalphoto")]

    operations = [migrations.RunPython(seed_catalog, migrations.RunPython.noop)]
