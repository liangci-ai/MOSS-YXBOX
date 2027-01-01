"""使用隔离存档和本地 aiohttp 测试客户端检查后端路由。"""

import base64
import importlib.util
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer


ROOT = Path(__file__).resolve().parents[1]
routes = web.RouteTableDef()
server_stub = SimpleNamespace(PromptServer=SimpleNamespace(instance=SimpleNamespace(routes=routes)))
spec = importlib.util.spec_from_file_location(
    "yxbox_routes_test", ROOT / "__init__.py", submodule_search_locations=[str(ROOT)]
)
plugin = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = plugin
with patch.dict(sys.modules, {"server": server_stub}):
    spec.loader.exec_module(plugin)


class RouteTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix="yx_routes_", dir=ROOT / "tests")
        self.addCleanup(self.directory.cleanup)
        self.root_patch = patch.object(plugin, "_store_root", return_value=self.directory.name)
        self.root_patch.start()
        self.addCleanup(self.root_patch.stop)
        app = web.Application(client_max_size=4 * 1024 * 1024)
        app.add_routes(routes)
        self.client = TestClient(TestServer(app))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)

    async def test_store_missing_invalid_and_corrupt(self):
        response = await self.client.get('/moss_yxbox/store/tags_custom')
        self.assertEqual((await response.json())["data"], None)
        response = await self.client.post('/moss_yxbox/store/tags_custom', json={"data": {"items": ["测试"]}})
        self.assertEqual(response.status, 200)
        response = await self.client.get('/moss_yxbox/store/tags_custom')
        self.assertEqual((await response.json())["data"], {"items": ["测试"]})
        response = await self.client.get('/moss_yxbox/store/unknown')
        self.assertEqual(response.status, 404)
        (Path(self.directory.name) / 'tags_custom.json').write_text('{', encoding='utf-8')
        response = await self.client.get('/moss_yxbox/store/tags_custom')
        self.assertEqual(response.status, 500)

    async def test_tag_database_import_and_bad_inputs(self):
        path = Path(self.directory.name) / 'fixture.db'
        db = sqlite3.connect(path)
        try:
            db.executescript('''
                CREATE TABLE tag_groups (id_index INTEGER, name TEXT);
                CREATE TABLE tag_subgroups (id_index INTEGER, group_id INTEGER, name TEXT);
                CREATE TABLE tag_tags (id_index INTEGER, subgroup_id INTEGER, text TEXT, desc TEXT);
                INSERT INTO tag_groups VALUES (1, '人物');
                INSERT INTO tag_subgroups VALUES (2, 1, '外貌');
                INSERT INTO tag_tags VALUES (1, 2, 'blue eyes', '蓝眼睛');
            ''')
        finally:
            db.close()
        payload = base64.b64encode(path.read_bytes()).decode('ascii')
        response = await self.client.post('/moss_yxbox/taglib/import', json={"data": payload})
        result = await response.json()
        self.assertEqual(response.status, 200)
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["groups"][0]["subs"][0]["tags"], [["blue eyes", "蓝眼睛"]])
        for data in ('%%%=', base64.b64encode(b'not a sqlite database').decode('ascii')):
            response = await self.client.post('/moss_yxbox/taglib/import', json={"data": data})
            self.assertEqual(response.status, 400)
            self.assertFalse((await response.json())["ok"])

    async def test_backup_rejects_duplicate_and_preserves_original(self):
        payload = {"dir": self.directory.name, "name": "moss_yxbox_tags_test.json", "data": {"value": 1}}
        response = await self.client.post('/moss_yxbox/backup', json=payload)
        self.assertEqual(response.status, 200)
        payload["data"] = {"value": 2}
        response = await self.client.post('/moss_yxbox/backup', json=payload)
        self.assertEqual(response.status, 409)
        stored = json.loads((Path(self.directory.name) / payload["name"]).read_text(encoding='utf-8'))
        self.assertEqual(stored, {"value": 1})


if __name__ == '__main__':
    unittest.main()
