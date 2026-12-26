"""在插件根目录运行：python -B tests/test_palette.py。无需启动 ComfyUI 或加载模型。"""

import importlib.util
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


spec = importlib.util.spec_from_file_location("yxbox_nodes", Path(__file__).resolve().parents[1] / "nodes.py")
nodes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nodes)

RECT = {"x": 0, "y": 0, "w": 64, "h": 64}
COLORS = ["#000000", "#00FF00", "#AABBCC", "#123ABC", "#FFFFFF", "#DDEEFF", "#000000"]


def render(canvas, caption="", upstream=""):
    return nodes.MOSS_YXBOX().run(
        画布宽=64, 画布高=64, 整体描述=caption, 画布数据=json.dumps(canvas), 布局提示词输入=upstream,
    )["result"]


class PaletteTests(unittest.TestCase):
    def setUp(self):
        # 不导入 ComfyUI 服务端；默认测本地路径，官方接口另用替身模拟版本差异。
        modules = patch.dict(sys.modules, {"comfy_extras": None, "comfy_extras.nodes_moss_image": None})
        modules.start()
        self.addCleanup(modules.stop)

    def test_normalize_preserves_order_repeats_and_all_types(self):
        raw = ["000", " #0f0 ", "aBc", "123abc", "#ffffff", "#DEF", "#000", "##000", 123, None, "ggg", "f" * 8]
        canvas = {"summaryPalette": raw, "boxes": [
            {**RECT, "type": "text", "text": "字", "palette": raw},
            {**RECT, "type": "obj", "hidden": True, "palette": ["#123456"]},
            {**RECT, "type": "character", "color_palette": ["abc"]},
            {**RECT, "type": "obj", "displayColor": "#010203"},
        ]}
        prompt, _, frames, elements, _, _, draft = render(canvas, " 整图 ")
        for text in (prompt, draft):
            result = json.loads(text)
            self.assertEqual(result["summary"], {"caption": "整图", "palette": COLORS})
            items = result["items"]
            self.assertEqual([item["label"] for item in items], ["object", "character", "text"])
            self.assertNotIn("palette", items[0])
            self.assertEqual(items[1]["palette"], ["#AABBCC"])
            self.assertEqual(items[2]["palette"], COLORS)
            self.assertEqual(items[2]["text"], "字")
            self.assertNotIn("#010203", text)
        self.assertEqual(elements[2]["color_palette"], COLORS)
        self.assertEqual(frames[2]["metadata"]["palette"], COLORS)
        self.assertEqual(json.loads(prompt)["items"][0]["bbox"], [-32, -32, 32, 32])
        self.assertEqual(json.loads(draft)["items"][0]["bbox"], [0, 0, 64, 64])

    def test_missing_empty_and_malformed_palettes_are_omitted(self):
        for value in (None, [], "#000", 123, {}, ["invalid", "##fff", -1]):
            with self.subTest(value=value):
                box = RECT if value is None else {**RECT, "palette": value, "color_palette": ["aaa"]}
                prompt, _, _, elements, _, _, draft = render({"summaryPalette": value, "boxes": [box]})
                self.assertNotIn("palette", prompt)
                self.assertNotIn("palette", draft)
                self.assertNotIn("color_palette", elements[0])

    def test_no_visible_boxes_keep_plain_prompt_and_roundtrip_draft(self):
        for boxes in ([], [{**RECT, "hidden": True, "palette": ["abc"]}]):
            canvas = {"summaryPalette": COLORS, "boxes": boxes, "prefix": "前", "suffix": "后"}
            prompt, _, frames, elements, _, _, draft = render(canvas, "描述")
            self.assertEqual((prompt, frames, elements), ("前\n描述\n后", [], []))
            self.assertTrue(draft.startswith("前\n{") and draft.endswith("}\n后"))
            data = json.loads(draft[2:-2])
            self.assertEqual(data["items"], [])
            self.assertEqual(data["summary"]["palette"], COLORS)
            result = render({}, upstream=draft)
            self.assertEqual(result[0], "描述")
            self.assertEqual(json.loads(result[-1]), data)

    def test_socket_reads_both_formats_but_cannot_overwrite_canvas(self):
        layout = {"summary": {"caption": "上游", "color_palette": ["#abc"]},
                  "items": [{"bbox": [0, 0, 64, 64], "color_palette": COLORS}]}
        result = render({}, upstream=json.dumps(layout))
        for source in (result[0], result[-1]):
            parsed = json.loads(render({}, upstream=source)[0])
            self.assertEqual(parsed["summary"], {"caption": "上游", "palette": ["#AABBCC"]})
            self.assertEqual(parsed["items"][0]["palette"], COLORS)
            current = render({"summaryPalette": ["000"]}, upstream=source)
            self.assertEqual(current[0], "")
            self.assertEqual(json.loads(current[-1])["summary"]["palette"], ["#000000"])
            self.assertNotIn("palette", render({"boxes": [RECT]}, upstream=source)[0])

    def test_official_five_color_limit_is_not_inherited(self):
        canvas = {"summaryPalette": COLORS, "boxes": [{**RECT, "palette": COLORS}]}
        expected = render(canvas, "整图")
        build = Mock(return_value=[{**expected[3][0], "color_palette": COLORS[:5]}])
        layout = json.loads(expected[0])
        del layout["summary"]["palette"]
        execute = Mock(return_value=SimpleNamespace(args=(json.dumps(layout),)))
        with patch.dict(sys.modules, {
            "comfy_extras": SimpleNamespace(nodes_bounding_boxes=SimpleNamespace(build_elements=build)),
            "comfy_extras.nodes_moss_image": SimpleNamespace(MOSSImageLayoutPrompt=SimpleNamespace(execute=execute)),
        }):
            with patch.object(nodes, "_compile_layout_local", side_effect=AssertionError("unexpected fallback")):
                self.assertEqual(render(canvas, "整图")[0], expected[0])
            build.assert_called_once()
            self.assertEqual(execute.call_args.kwargs["element"][0]["color_palette"], COLORS)
            layout["items"][0]["palette"] = COLORS[:5]
            execute.return_value = SimpleNamespace(args=(json.dumps(layout),))
            self.assertEqual(render(canvas, "整图")[0], expected[0])

    def test_cache_ignores_only_display_color_not_prompt_palettes(self):
        def fingerprint(box, summary=None):
            data = {"boxes": [{**RECT, **box}], "summaryPalette": summary}
            return nodes.MOSS_YXBOX.IS_CHANGED(画布数据=json.dumps(data))

        self.assertEqual(fingerprint({}), fingerprint({"displayColor": "#ABCDEF"}))
        self.assertNotEqual(fingerprint({}), fingerprint({"palette": COLORS}))
        self.assertNotEqual(fingerprint({}), fingerprint({}, COLORS))


if __name__ == "__main__":
    unittest.main()
