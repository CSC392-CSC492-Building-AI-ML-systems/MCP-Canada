from unittest.mock import patch

from django.test import TestCase

from .management.commands.import_historical_photos import capture_range, commons_by_year, commons_category_tree, depicts_place, is_image_url
from .models import HistoricalPhoto
from .photo_context import photo_context
from .photo_geolocation import resolve_commons_locations


class HistoricalPhotosTests(TestCase):
    def test_capture_metadata_is_not_inferred_from_upload_date(self):
        self.assertIsNone(capture_range("digitized 2021"))
        self.assertIsNone(capture_range("1999-12-31"))
        self.assertEqual(tuple(map(str, capture_range("Taken on 22 April 2011, 11:41"))),
                         ("2011-04-22", "2011-04-22"))
        self.assertEqual(tuple(map(str, capture_range("2000-05"))), ("2000-05-01", "2000-05-31"))

    def test_capture_date_supports_timezones_and_explicit_year_ranges(self):
        self.assertEqual(tuple(map(str, capture_range("2018-07-04T19:22:58.000-0400"))), ("2018-07-04", "2018-07-04"))
        self.assertEqual(tuple(map(str, capture_range("between 2002 and 2003"))), ("2002-01-01", "2003-12-31"))
        self.assertEqual(tuple(map(str, capture_range("July 4, 2018"))), ("2018-07-04", "2018-07-04"))
        self.assertIsNone(capture_range("uploaded July 4, 2018"))

    @patch("api.photo_geolocation.entities")
    def test_structured_resolution_distinguishes_camera_and_subject(self, entities):
        point = {"latitude": 43.65, "longitude": -79.4, "precision": 0.0001, "globe": "http://www.wikidata.org/entity/Q2"}
        claim = {"mainsnak": {"datavalue": {"value": point}}}
        related = {"mainsnak": {"datavalue": {"value": {"id": "Q7"}}}}
        entities.side_effect = [
            {"M1": {"statements": {"P1259": [claim], "P9149": [claim]}},
             "M2": {"statements": {"P180": [related]}}},
            {"Q7": {"claims": {"P625": [claim]}}},
        ]
        resolved = resolve_commons_locations("https://commons.wikimedia.org/w/api.php",
                                             [{"pageid": 1}, {"pageid": 2}], "test")
        self.assertEqual(resolved[1]["precision"], "camera position")
        self.assertEqual(resolved[2]["precision"], "depicted Wikidata location")
        self.assertEqual(resolved[2]["source"], "https://www.wikidata.org/wiki/Q7")

    def test_place_discovery_uses_visible_subjects(self):
        self.assertTrue(depicts_place({"title": "Queen St. in Toronto", "description": ""}))
        self.assertTrue(depicts_place({"title": "In Toronto", "description": "The facade of the library"}))
        self.assertFalse(depicts_place({"title": "A portrait in Toronto", "description": ""}))
        self.assertFalse(depicts_place({"title": "Satellite view", "description": "Toronto waterfront"}))

    def test_educational_context_keeps_capture_and_milestone_separate(self):
        photo = {
            "id": "commons-example", "provider": "Wikimedia Commons", "title": "Union Station",
            "description": "The train shed", "captured_from": "2001-06-01",
            "attribution": "Photographer", "source_url": "https://commons.wikimedia.org/wiki/File:Example.jpg",
        }
        result = photo_context(photo)
        self.assertEqual(result["category"], "Transportation")
        self.assertEqual(result["eventDate"], "2021-07")
        self.assertEqual(photo["captured_from"], "2001-06-01")
        self.assertTrue(result["evidenceUrl"].startswith("https://www.toronto.ca/"))
        self.assertIsNone(photo_context({**photo, "provider": "KartaView"}))

    @patch("api.management.commands.import_historical_photos.sleep")
    @patch("api.management.commands.import_historical_photos.commons_page")
    def test_year_discovery_paginates_geographic_search(self, page, _sleep):
        page.side_effect = [([{"pageid": 1}], {"continue": "-||", "gsroffset": 50}),
                            ([{"pageid": 2}], None)]
        self.assertEqual(list(commons_by_year(2001, 3)), [{"pageid": 1}, {"pageid": 2}])
        first, second = page.call_args_list
        self.assertIn('deepcat:"2001 in Toronto"', first.kwargs["gsrsearch"])
        self.assertIn("nearcoord:", first.kwargs["gsrsearch"])
        self.assertEqual(second.kwargs["gsroffset"], 50)

    @patch("api.management.commands.import_historical_photos.sleep")
    @patch("api.management.commands.import_historical_photos.commons_page")
    def test_category_crawl_visits_decades_years_and_relevant_subcategories(self, page, _sleep):
        photo = {"ns": 6, "title": "File:Photo.jpg"}
        def category_response(**params):
            name = params["gcmtitle"]
            if name == "Category:2000 in Toronto":
                return ([{"ns": 14, "title": "Category:2000 transportation in Toronto"},
                         {"ns": 14, "title": "Category:Unrelated"}], None)
            return ([photo] if name == "Category:2000 transportation in Toronto" else [], None)

        page.side_effect = category_response
        self.assertEqual(list(commons_category_tree(32, 1)), [photo])
        visited = [call.kwargs["gcmtitle"] for call in page.call_args_list]
        self.assertIn("Category:Toronto in the 2000s", visited)
        self.assertIn("Category:2026 in Toronto", visited)
        self.assertNotIn("Category:Unrelated", visited)

    @patch("api.management.commands.import_historical_photos.http.client.HTTPSConnection")
    def test_asset_verification_only_checks_headers(self, connect):
        remote = connect.return_value
        response = remote.getresponse.return_value
        response.status = 200
        response.getheader.return_value = "image/jpeg"
        self.assertTrue(is_image_url("https://thumb.wikimedia.org/example.jpg"))
        self.assertEqual(remote.request.call_args.args[:2], ("HEAD", "/example.jpg"))
        response.read.assert_not_called()
        self.assertFalse(is_image_url("https://unapproved.example/example.jpg"))
        self.assertEqual(connect.call_count, 1)

    @patch("api.management.commands.import_historical_photos.http.client.HTTPSConnection")
    def test_kartaview_range_verifies_headers_without_reading_images(self, connect):
        remote = connect.return_value
        response = remote.getresponse.return_value
        response.status = 206
        response.getheader.return_value = "image/jpeg"
        self.assertTrue(is_image_url("https://cdn.kartaview.org/example"))
        self.assertEqual(remote.request.call_args.args[:2], ("GET", "/example"))
        self.assertEqual(remote.request.call_args.kwargs["headers"]["Range"], "bytes=0-0")
        response.read.assert_not_called()

    def test_filters_date_overlap_and_viewport(self):
        HistoricalPhoto.objects.all().delete()
        for key, start, end, lat, lng in (
            ("before", "1999-12-31", "2000-05-31", "43.66", "-79.38"),
            ("commons-11235527", "2000-05-01", "2000-05-31", "43.66", "-79.38"),
            ("uncurated", "2000-05-01", "2000-05-31", "43.66", "-79.38"),
            ("match", "2000-05-01", "2000-05-31", "43.66", "-79.38"),
            ("after", "2010-01-01", "2010-01-01", "43.66", "-79.38"),
            ("outside", "2000-05-01", "2000-05-31", "43.78", "-79.27"),
        ):
            HistoricalPhoto.objects.create(
                id=key, title=key, captured_from=start, captured_to=end,
                context={} if key == "uncurated" else {"category": "Architecture"},
                latitude=lat, longitude=lng, provider="Test",
                image_url=f"https://upload.wikimedia.org/{key}.jpg",
                thumbnail_url=f"https://thumb.wikimedia.org/{key}.jpg",
                source_url="https://commons.wikimedia.org/", attribution="Test",
                licence="CC BY 4.0", licence_url="https://creativecommons.org/licenses/by/4.0/",
            )
        response = self.client.get("/api/historical-photos/", {
            "from": "2000-05-15", "to": "2000-05-15", "bbox": "-79.4,43.64,-79.36,43.68",
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual([photo["id"] for photo in response.json()["photos"]], ["match"])
        self.assertEqual(response.json()["photos"][0]["thumbnail"], "https://thumb.wikimedia.org/match.jpg")

    def test_rejects_invalid_dates_and_nonfinite_viewport(self):
        for start, bbox in [("1999-12-31", "-79.4,43.64,-79.36,43.68"), ("2000-05-15", "NaN,43,-79,44")]:
            response = self.client.get("/api/historical-photos/", {"from": start, "to": "2000-05-15", "bbox": bbox})
            self.assertEqual(response.status_code, 400)
