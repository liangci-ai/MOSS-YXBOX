"""在插件根目录运行：python -B tests/test_palette.py。无需启动 ComfyUI 或加载模型。"""

import importlib.util
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import numpy as np
from PIL import Image, ImageDraw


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

    def test_bad_rectangles_do_not_discard_the_valid_neighbor(self):
        bad = [{**RECT, 'w': 0}, {**RECT, 'h': 'NaN'}, {**RECT, 'x': 'Infinity'}, {**RECT, 'y': 10**30}]
        self.assertEqual(render({'boxes': bad + [RECT]})[0], render({'boxes': [RECT]})[0])
        self.assertEqual(render({'boxes': 123, 'prefix': '前', 'suffix': '后'})[0], '前\n后')

    def test_empty_batch_and_invalid_pixels_do_not_mutate_source(self):
        self.assertIsNone(nodes._bg_array(np.empty((0, 4, 4, 3), dtype=np.float32)))
        original = np.array([[[[np.nan, -1., 2.]]], [[[1., 1., 1.]]]], dtype=np.float32)
        snapshot = original.copy()
        np.testing.assert_array_equal(nodes._bg_array(original), [[[0., 0., 1.]]])
        np.testing.assert_array_equal(original, snapshot)

    def test_center_crop_and_size_rounding(self):
        for size in ((4096, 2), (2, 4096)):
            image = Image.new('RGB', size, 'black')
            cx, cy = (v // 2 for v in size)
            image.paste('white', (max(0, cx - 8), max(0, cy - 8), min(size[0], cx + 8), min(size[1], cy + 8)))
            fitted = nodes._fit_image(image, 64, 64, '裁切')
            self.assertEqual(fitted.size, (64, 64))
            self.assertEqual(fitted.getpixel((32, 32)), (255, 255, 255))
        self.assertEqual(nodes._round_nearest(72, 16), 80)
        self.assertEqual(nodes._round_nearest(64.5, 0), 65)

    def test_preview_keeps_identity_after_reordering_and_hiding(self):
        boxes = [
            {**RECT, 'x': 256, 'no': 107, 'type': '角色框', 'displayColor': '#9d87fa', 'palette': ['#FF1833']},
            {**RECT, 'x': 0, 'no': 1, 'type': '物体框', 'displayColor': ''},
            {**RECT, 'x': 192, 'no': 5, 'hidden': True},
            {**RECT, 'x': 128, 'no': 47, 'type': '文字框', 'displayColor': '#ff6e95', 'palette': COLORS},
            {**RECT, 'x': 64, 'no': 2, 'type': '角色框', 'displayColor': '', 'palette': ['#FF1833']},
        ]
        with patch.object(ImageDraw.ImageDraw, 'text', autospec=True, side_effect=ImageDraw.ImageDraw.text) as draw:
            result = render({'width': 320, 'height': 64, 'boxes': boxes})
        # Check the text actually drawn at each location, not just the sequence of numbers.
        self.assertEqual([(call.args[1][0] // 64, call.args[2]) for call in draw.call_args_list],
                         [(1, '02'), (2, '47'), (0, '01'), (4, '107')])
        pixels = (result[1][0].numpy() * 255).round().astype(np.uint8)
        for x, color in [(0, '#4EA1FF'), (64, '#3DDC97'), (128, '#FF6E95'), (256, '#9D87FA')]:
            np.testing.assert_array_equal(pixels[36, x], nodes._hex_rgb(color))
            np.testing.assert_array_equal(pixels[9, x + 3], nodes._hex_rgb(color))
        np.testing.assert_array_equal(pixels[:, 192:256], np.broadcast_to([24, 24, 27], (64, 64, 3)))
        for i, color in enumerate(COLORS):
            np.testing.assert_array_equal(pixels[1, 128 + int((i + .5) * 64 / len(COLORS))], nodes._hex_rgb(color))
        changed = render({'width': 320, 'height': 64, 'boxes': [{**boxes[0], 'no': 9, 'displayColor': '#000'}, *boxes[1:]]})
        self.assertFalse(np.array_equal(result[1].numpy(), changed[1].numpy()))
        for slot in (0, 2, 3, 4, 5, 6):
            self.assertEqual(result[slot], changed[slot])

    def test_preview_missing_numbers_and_legacy_color_migration(self):
        # Reserve hidden and explicitly numbered layers before assigning the remaining numbers.
        data = {'boxes': [{**RECT, 'type': '文字框', 'displayColor': '', 'palette': ['#123']},
                          {**RECT, 'no': 2, 'hidden': True}, {**RECT, 'hidden': True},
                          {**RECT, 'no': 1, 'palette': ['#123']}]}
        boxes = nodes._parse_canvas(json.dumps(data))[0]
        self.assertEqual([(tag, rgb) for _, tag, rgb in nodes._preview_boxes(boxes)],
                         [('01', (17, 34, 51)), ('04', (255, 209, 102))])
        # The first row is drawn last. Moving it below the old layer must swap the visible border.
        for rows, expected in [(data['boxes'], (255, 209, 102)), (data['boxes'][::-1], (17, 34, 51))]:
            preview = render({'boxes': rows})[1]
            np.testing.assert_array_equal((preview[0, 32, 0].numpy() * 255).round(), expected)

    def test_preview_socket_palette_is_not_a_display_color(self):
        layout = {'width': 64, 'height': 64, 'items': [
            {'label': label, 'bbox': [0, 0, 64, 64], 'palette': ['#ff0000']}
            for label in ('object', 'character', 'text')]}
        boxes = nodes._layout_from_text(json.dumps(layout), 64, 64)[1]
        self.assertEqual([(tag, rgb) for _, tag, rgb in nodes._preview_boxes(boxes)],
                         [('01', (78, 161, 255)), ('02', (61, 220, 151)), ('03', (255, 209, 102))])

    def test_preview_prompt_modes_preserve_content_and_box_identity(self):
        data = {'width': 512, 'height': 112, 'boxes': [
            {**RECT, 'x': 256, 'no': 107, 'type': '文字框', 'w': 240, 'h': 100,
             'text': 'Title\nLine', 'desc': 'letters', 'displayColor': '#FF6E95', 'palette': COLORS},
            {**RECT, 'no': 1, 'w': 240, 'h': 100, 'desc': 'Blue cup beside a window. ' * 12},
            {**RECT, 'no': 4, 'desc': 'Never visible', 'hidden': True},
        ]}
        original = render(data, 'Scene')
        fingerprints = set()
        for mode in ('full', 'brief', 'hidden'):
            canvas = {**data, 'boxPromptMode': mode}
            fingerprints.add(nodes.MOSS_YXBOX.IS_CHANGED(画布数据=json.dumps(canvas)))
            with patch.object(ImageDraw.ImageDraw, 'text', autospec=True, side_effect=ImageDraw.ImageDraw.text) as draw:
                result = render(canvas, 'Scene')
            for slot in (0, 2, 3, 4, 5, 6):
                self.assertEqual(result[slot], original[slot])
            values = [c.args[2] for c in draw.call_args_list]
            self.assertEqual([s for s in values if s.isdecimal()], ['01', '107'])
            self.assertNotIn('Never visible', values)
            if mode == 'full':
                np.testing.assert_array_equal(result[1], original[1])
                self.assertIn('letters', values)
            elif mode == 'brief':
                self.assertEqual(len(values), 4)
                self.assertTrue(values[1].startswith('Blue') and values[1].endswith('…'))
                self.assertEqual(values[3], 'Title Line')
            else:
                self.assertEqual(values, ['01', '107'])
            np.testing.assert_array_equal(result[1][0, :4], original[1][0, :4])
        self.assertEqual(len(fingerprints), 3)
        np.testing.assert_array_equal(render({**data, 'boxPromptMode': 'unknown'})[1], original[1])

    def test_preview_mode_with_socket_only_and_empty_canvas(self):
        layout = {'width': 64, 'height': 64, 'items': [
            {'label': 'character', 'caption': 'Visible', 'bbox': [0, 0, 64, 64]}]}
        result = render({'boxPromptMode': 'hidden'}, upstream=json.dumps(layout))
        self.assertEqual(json.loads(result[0])['items'][0]['caption'], 'Visible')
        blank = render({'boxes': [{**RECT, 'type': '角色框'}]})
        np.testing.assert_array_equal(result[1], blank[1])

    def test_cache_tracks_preview_and_palettes_but_ignores_temporary_urls(self):
        def fingerprint(box, summary=None):
            data = {"boxes": [{**RECT, **box}], "summaryPalette": summary}
            return nodes.MOSS_YXBOX.IS_CHANGED(画布数据=json.dumps(data))

        self.assertNotEqual(fingerprint({'displayColor': ''}), fingerprint({'displayColor': '#ABCDEF'}))
        self.assertNotEqual(fingerprint({'no': 1}), fingerprint({'no': 107}))
        self.assertEqual(fingerprint({'url': 'first.png'}), fingerprint({'url': 'second.png'}))
        self.assertNotEqual(fingerprint({}), fingerprint({"palette": COLORS}))
        self.assertNotEqual(fingerprint({}), fingerprint({}, COLORS))


if __name__ == "__main__":
    unittest.main()
