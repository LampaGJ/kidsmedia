# @pocTriage: unit tests for resolve_year in tools/build-site.py (the episode air-year rule).
# Run: python3 -I tests/test_years.py
import importlib.util, os, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("build_site", os.path.join(HERE, "..", "tools", "build-site.py"))
bs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bs)
r = bs.resolve_year


class Years(unittest.TestCase):
    def test_air_year_wins_over_the_dvd_tag(self):
        self.assertEqual(r(2003, 1992, 1992, 1992), (1992, "tvmaze"))
        self.assertEqual(r(2003, None, 1993, None), (1993, "tvmaze"))

    def test_show_year_only_without_a_tvmaze_match(self):
        self.assertEqual(r(2003, 1992, None, 1992), (1992, "show"))

    def test_tag_is_last_and_never_far_from_the_reference_year(self):
        self.assertEqual(r(1995, None, None, None), (1995, "tag"))          # nothing to compare with
        self.assertEqual(r(1995, None, None, 1992), (1995, "tag"))          # within 5 years
        self.assertEqual(r(1997, None, None, 1992), (1997, "tag"))          # exactly 5
        self.assertEqual(r(2003, None, None, 1992), (None, "omitted"))      # DVD year, 11 years off
        self.assertEqual(r(None, None, None, 1992), (None, "none"))


if __name__ == "__main__":
    unittest.main()
