"""Install additional verified Toronto place-photo metadata."""
from importlib import import_module

from django.db import migrations

seed_catalog = import_module("api.migrations.0005_seed_historical_photos").seed_catalog


class Migration(migrations.Migration):
    dependencies = [("api", "0008_expand_annual_photo_coverage")]

    operations = [migrations.RunPython(seed_catalog, migrations.RunPython.noop)]
