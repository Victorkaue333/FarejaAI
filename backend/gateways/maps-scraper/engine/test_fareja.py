#!/usr/bin/env python3
"""Testes das alterações do Fareja no motor do kit (ver NOTICE): interface web desligada, token obrigatório
em todas as rotas, Host da rede Docker por lista, sem retentativa após bloqueio e bloqueio visível no
Progress. Sem rede, sem Chrome (usa os fakes do test_engine)."""
import os, sys, threading, unittest, unittest.mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import jobs, serve  # noqa: E402
from test_engine import RESULTS, Fakes, Server  # noqa: E402

KEY = "k" * 40


class KeyEverywhere(Server):
    key = KEY

    def test_ui_routes_are_gone_even_with_the_key(self):
        for path in serve.UI_PATHS:
            self.assertEqual(self.call("GET", path, headers={"X-API-Key": KEY})[0], 404, path)

    def test_no_route_skips_the_key(self):
        for path in ("/", "/api/docs", "/api/openapi.json", "/api/v1/jobs"):
            self.assertEqual(self.call("GET", path)[0], 401, path)
        self.assertEqual(self.call("GET", "/api/v1/jobs", headers={"X-API-Key": KEY})[0], 200)


class AllowedHosts(Fakes):
    def setUp(self):
        super().setUp()
        self.servers = serve.make_servers(0, self.store, self.worker, KEY, allowed_hosts=("maps-scraper",))
        self.port = self.servers[0].server_address[1]
        for s in self.servers:
            threading.Thread(target=s.serve_forever, daemon=True).start()

    def tearDown(self):
        for s in self.servers:
            s.shutdown()
            s.server_close()
        super().tearDown()

    def get(self, host):
        import http.client
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        c.request("GET", "/api/v1/jobs", headers={"Host": host, "X-API-Key": KEY})
        r = c.getresponse()
        r.read()
        c.close()
        return r.status

    def test_docker_service_name(self):
        self.assertEqual(self.get("maps-scraper:8791"), 200)
        self.assertEqual(self.get("MAPS-SCRAPER"), 200)
        self.assertEqual(self.get(f"localhost:{self.port}"), 200)
        self.assertEqual(self.get("maps-scraper.evil.com"), 421)
        self.assertEqual(self.get("evil.com"), 421)
        self.assertEqual(self.get("maps-scraper:abc"), 421)


class StartupChecks(unittest.TestCase):
    def test_key_is_required_and_long(self):
        for bad in ("", "   ", "short"):
            with self.assertRaises(ValueError):
                serve.check_key(bad)
        self.assertEqual(serve.check_key(f" {KEY} "), KEY)

    def test_allowed_hosts_parse(self):
        self.assertEqual(serve.parse_allowed(" maps-scraper, Scraper "), ("maps-scraper", "scraper"))
        self.assertEqual(serve.parse_allowed(""), ())
        for bad in ("*", "a b", "evil.com:80", "-x"):
            with self.assertRaises(ValueError):
                serve.parse_allowed(bad)

    def test_main_refuses_to_start_without_key(self):
        argv = ["serve.py", "--port", "0", "--data", "unused"]
        env = {"SCRAPER_API_KEY": "", "SCRAPER_ALLOWED_HOSTS": ""}
        with unittest.mock.patch.object(sys, "argv", argv), unittest.mock.patch.dict(os.environ, env), \
             unittest.mock.patch.object(serve, "read_env", return_value={**env, "SCRAPER_PORT": "", "SCRAPER_HEADLESS": ""}), \
             self.assertRaises(SystemExit) as cm:
            serve.main()
        self.assertIn("SCRAPER_API_KEY", str(cm.exception))


class BlockStops(Fakes):
    def test_no_retry_and_blocked_in_progress(self):
        self.assertEqual(jobs.BACKOFF, ())
        RESULTS["cafes in Austin"] = ([], "blocked")
        _, job = self.run_one()
        job = jobs.public(job)
        self.assertEqual(job["Status"], "failed")
        self.assertIn("unusual-traffic", job["Error"])
        self.assertTrue(job["Progress"].get("blocked"))


if __name__ == "__main__":
    unittest.main()
