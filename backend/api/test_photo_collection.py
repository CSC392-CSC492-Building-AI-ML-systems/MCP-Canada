from types import SimpleNamespace
from unittest.mock import Mock, patch
import sqlite3

from django.test import SimpleTestCase

from .management.commands.collect_toronto_photos import SCHEMA, Command, candidate, enqueue
from .photo_collection import MetadataClient, image_status, retry_delay
from .photo_coverage import project, unproject


class PhotoCollectionTests(SimpleTestCase):
    def test_toronto_grid_projection_round_trips(self):
        for lon, lat in [(-79.62, 43.60), (-79.38, 43.72), (-79.12, 43.83)]:
            restored_lon, restored_lat = unproject(*project(lon, lat))
            self.assertAlmostEqual(restored_lon, lon, places=7)
            self.assertAlmostEqual(restored_lat, lat, places=7)

    def test_saturated_grid_splits_and_deduplicates_overlapping_hits(self):
        with sqlite3.connect(":memory:") as db:
            db.row_factory = sqlite3.Row
            db.executescript(SCHEMA)
            command = Command()
            command.client = Mock()
            command.coverage = Mock()
            command.coverage.cell.return_value = ("area", 0)
            command.client.commons.return_value = {
                "query": {"geosearch": [{"pageid": 9}] * 100},
            }
            command.register_cell(db, 0, 0, 1000, "area", 0)
            command.register_cell(db, 1000, 0, 1000, "area", 0)
            for name in ("0,0,1000", "1000,0,1000"):
                job = db.execute("SELECT * FROM jobs WHERE name=?", (name,)).fetchone()
                self.assertIsNone(command.discovery_page(db, job))
            self.assertEqual(command.client.commons.call_args.kwargs["gsnamespace"], 6)
            self.assertGreater(command.client.commons.call_args.kwargs["gsradius"], 707)
            self.assertEqual(db.execute("SELECT count(*) FROM candidates").fetchone()[0], 1)
            self.assertEqual(db.execute("SELECT count(*) FROM balanced_hits").fetchone()[0], 2)
            self.assertEqual(db.execute("SELECT count(*) FROM grid_cells WHERE size=500").fetchone()[0], 8)

    def test_category_checkpoint_pages_and_deduplicates(self):
        with sqlite3.connect(":memory:") as db:
            db.row_factory = sqlite3.Row
            db.executescript(SCHEMA)
            enqueue(db,"category","Toronto")
            db.execute("UPDATE jobs SET cursor=?", ('{"continue":"-||","cmcontinue":"next"}',))
            command = Command()
            command.depth = 2
            command.client = Mock()
            command.client.commons.return_value = {
                "query":{"categorymembers":[{"ns":6,"pageid":5},{"ns":14,"title":"Category:Toronto buildings"}]},
                "continue":{"cmcontinue":"later"},
            }
            candidate(db,"commons","5")
            result = command.discovery_page(db,db.execute("SELECT * FROM jobs").fetchone())
            self.assertEqual(result,{"cmcontinue":"later"})
            self.assertEqual(command.client.commons.call_args.kwargs["cmcontinue"],"next")
            self.assertEqual(db.execute("SELECT count(*) FROM candidates").fetchone()[0],1)
            self.assertEqual(db.execute("SELECT count(*) FROM jobs").fetchone()[0],2)

    @patch("api.photo_collection.os.environ", {"OPENVERSE_CLIENT_ID":"test","OPENVERSE_CLIENT_SECRET":"secret"})
    def test_openverse_client_reuses_token(self):
        client = MetadataClient()
        client.request = Mock(side_effect=[{"access_token":"temporary","expires_in":3600},{"results":[]},{"results":[]}])
        client.openverse("Toronto",1)
        client.openverse("Toronto",2)
        self.assertEqual(client.request.call_count,3)
        self.assertIn(b"grant_type=client_credentials",client.request.call_args_list[0].kwargs["post"])
        self.assertEqual(client.request.call_args.kwargs["headers"]["Authorization"],"Bearer temporary")

    @patch("api.photo_collection.http.client.HTTPSConnection")
    def test_image_head_falls_back_to_bounded_get(self, connect):
        conn=connect.return_value
        image=Mock(status=206)
        image.getheader.return_value="image/jpeg"
        conn.getresponse.side_effect=[SimpleNamespace(status=405,getheader=lambda _key, default="":default),image]
        self.assertEqual(image_status("https://upload.wikimedia.org/example",{"upload.wikimedia.org"},{"image/jpeg"})[0],"verified")
        self.assertEqual(conn.request.call_args.kwargs["headers"]["Range"],"bytes=0-0")
        image.read.assert_not_called()

    @patch("api.photo_collection.http.client.HTTPSConnection")
    def test_rate_limits_are_temporary(self, connect):
        response=Mock(status=429)
        response.getheader.side_effect=lambda key, default=None: "90" if key=="Retry-After" else default
        connect.return_value.getresponse.return_value=response
        self.assertEqual(image_status("https://upload.wikimedia.org/example",{"upload.wikimedia.org"},{"image/jpeg"}),
                         ("temporary","HTTP 429",90))
        self.assertEqual(retry_delay("180"),180)
