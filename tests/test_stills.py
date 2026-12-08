# @pocTriage: unit tests for the episode-still id and timestamp parsing in capture-stills.py.
# Run: python3 -I tests/test_stills.py
import importlib.util, os, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("capture_stills", os.path.join(HERE, "..", "claudedocs", "research", "2026-12-08-web-ui-coverflow", "capture-stills.py"))
cs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cs)


class Stills(unittest.TestCase):
    def test_id_maps_to_show_season_episode(self):
        self.assertEqual(cs.parse_id("s-bluey-s01e04"), ("s-bluey", 1, 4))
        self.assertEqual(cs.parse_id("s-batman-the-animated-series-s01e11"), ("s-batman-the-animated-series", 1, 11))
        self.assertEqual(cs.parse_id("s-the-simpsons-s12e100"), ("s-the-simpsons", 12, 100))
        self.assertIsNone(cs.parse_id("m-up"))
        self.assertIsNone(cs.parse_id("s-bluey-s1"))

    def test_frame_name_holds_tenths_of_a_second(self):
        self.assertEqual(cs.frame_time("/tmp/kidsmedia-stills/frames/s-bluey-s01e02/t001471.jpg"), ("s-bluey-s01e02", 147.1))
        self.assertEqual(cs.frame_time("/tmp/kidsmedia-stills/frames/s-batman-the-animated-series-s01e01/t011220.jpg"), ("s-batman-the-animated-series-s01e01", 1122.0))
        self.assertIsNone(cs.frame_time("/tmp/x/cand_s-bluey-s01e04.jpg"))


if __name__ == "__main__":
    unittest.main()
