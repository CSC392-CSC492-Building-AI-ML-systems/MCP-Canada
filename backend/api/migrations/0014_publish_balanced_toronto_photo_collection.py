"""Install the geographically expanded Toronto photographic metadata catalog."""
from importlib import import_module

from django.db import migrations

publish_catalog = import_module("api.migrations.0011_publish_curated_toronto_photos").publish_catalog


class Migration(migrations.Migration):
    dependencies = [("api", "0013_publish_large_toronto_photo_collection")]
    operations = [migrations.RunPython(publish_catalog, migrations.RunPython.noop)]
