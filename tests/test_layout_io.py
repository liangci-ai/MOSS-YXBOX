"""Layout exchange and queue-time synchronization. No models, workflow files or network."""
import importlib.util
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

spec = importlib.util.spec_from_file_location('yx_layout', Path(__file__).resolve().parents[1] / 'nodes.py')
nodes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nodes)


def layout(count, **dimensions):
    return json.dumps({
        **dimensions, 'summary': {'caption': f'海岸 🚢 {count}', 'palette': ['#123456']},
        'items': [{'label': 'text', 'text': f'字\n{i}', 'caption': f'item {i}',
                   'bbox': [10 + i, 12, 54 + i, 58], 'palette': ['#123456']} for i in range(count)],
    }, ensure_ascii=False)


def execute(canvas, text='', caption=''):
    return nodes.MOSS_YXBOX().run(画布数据=json.dumps(canvas), 画布宽=160, 画布高=96,
                                 布局提示词输入=text, 整体描述=caption)


class LayoutIOTests(unittest.TestCase):
    def setUp(self):
        stub = patch.dict(sys.modules, {'comfy_extras': None, 'comfy_extras.nodes_moss_image': None})
        stub.start()
        self.addCleanup(stub.stop)
        self.canvas = {'width': 320, 'height': 224, 'boxes': [
            {'type': '文字框', 'x': 30, 'y': 20, 'w': 80, 'h': 60, 'text': '手改', 'desc': 'manual'}]}

    def test_share_changes_only_first_output_both_compilers(self):
        canvas = {**self.canvas, 'prefix': '前', 'suffix': '后'}
        normal = execute(canvas, caption='Scene')['result']
        compiled = json.loads(normal[0][2:-2])
        self.assertEqual(set(compiled), {'summary', 'items', 'bbox_coord_space', 'bbox_format'})
        self.assertEqual(json.loads(normal[6][2:-2])['width'], 320)
        official = SimpleNamespace(execute=lambda **kw: SimpleNamespace(args=(json.dumps(compiled),)))
        for provider in (None, SimpleNamespace(MOSSImageLayoutPrompt=official)):
            with patch.dict(sys.modules, {'comfy_extras.nodes_moss_image': provider}):
                shared = execute({**canvas, 'exportLayoutSize': True}, caption='Scene')['result']
            self.assertEqual(shared[0], '前\n' + nodes._format_layout_json({'width': 320, 'height': 224, **compiled}) + '\n后')
            self.assertEqual(shared[2:], normal[2:])
            np.testing.assert_array_equal(shared[1], normal[1])
        self.assertNotEqual(nodes.MOSS_YXBOX.IS_CHANGED(画布数据=json.dumps(canvas)),
                            nodes.MOSS_YXBOX.IS_CHANGED(画布数据=json.dumps({**canvas, 'exportLayoutSize': True})))
        hidden = {**canvas, 'exportLayoutSize': True, 'boxes': [{**canvas['boxes'][0], 'hidden': True}]}
        self.assertEqual(execute(hidden, caption='Scene')['result'][0], '前\nScene\n后')

    def test_no_partial_or_inferred_dimensions(self):
        for bad in ({}, {'width': 120}, {'height': 144}, {'width': -50, 'height': 36},
                    {'width': 52.5, 'height': 63}, {'width': 20000, 'height': 18},
                    {'width': 400, 'canvas': {'height': 100}}, {'width': [160], 'height': 96}):
            for keep in [False, True]:
                with self.subTest(bad=bad, keep=keep):
                    result = execute({'keepLayoutSize': keep}, layout(1, **bad))['result']
                    self.assertEqual(result[4:6], (160, 96))
                    self.assertEqual(json.loads(result[6])['items'][0]['bbox'], [10, 12, 54, 58])
        centered = json.dumps({'bbox_coord_space': 'abs_centralized', 'bbox_format': 'yxyx',
                               'items': [{'bbox': [-288, -592, 352, 32]}]})
        caption, boxes, _, w, h = nodes._layout_from_text(centered, 1536, 1024)
        self.assertEqual((w, h), (1536, 1024))
        self.assertEqual([boxes[0][k] for k in ('x', 'y', 'w', 'h')], [176, 224, 624, 640])

    def test_keep_size_and_restore_size(self):
        for dims in ({'width': 320, 'height': 96}, {'canvas': {'width': '320', 'height': '96'}}):
            for keep in [True, False]:
                res = execute({'keepLayoutSize': keep, 'exportLayoutSize': True}, layout(1, **dims))['result']
                self.assertEqual(res[4:6], (160 if keep else 320, 96))
                self.assertEqual(json.loads(res[0])['width'], res[4])
                self.assertEqual(json.loads(res[6])['items'][0]['bbox'], [5, 12, 27, 58] if keep else [10, 12, 54, 58])

    def test_current_run_replaces_stale_layout_not_manual_edits(self):
        # Queue captured 24 old boxes. An upstream captioner only produces 21 at execution time.
        self.canvas['boxes'] *= 24
        self.canvas['layoutInputStamp'] = nodes._layout_stamp(layout(24))
        for count in [21, 8, 24]:
            incoming = layout(count)
            fresh = execute(self.canvas, incoming, 'last run')
            expected = execute({'width': 320, 'height': 224}, incoming)['result']
            result = fresh['result']
            self.assertEqual(fresh['ui']['layout_sync'][0]['text'], incoming)
            self.assertEqual(result[0], expected[0])
            self.assertEqual(result[2:], expected[2:])
            np.testing.assert_array_equal(result[1], expected[1])
            self.assertEqual([len(json.loads(result[i])['items']) for i in [0, 6]], [count, count])
            self.canvas['layoutInputStamp'] = nodes._layout_stamp(incoming)
            manual = execute(self.canvas, incoming, 'hand edited')
            self.assertNotIn('layout_sync', manual['ui'])
            self.assertEqual(json.loads(manual['result'][0])['summary']['caption'], 'hand edited')
            self.assertEqual(execute({'layoutInputStamp': self.canvas['layoutInputStamp']}, incoming)['result'][0], '')

    def test_late_text_prefix_and_invalid_input(self):
        canvas = {**self.canvas, 'layoutInputStamp': 'pending', 'prefix': 'old'}
        incoming = '新前置\n' + layout(2, width=400, height=240) + '\n新后置'
        result = execute(canvas, incoming)['result']
        self.assertEqual(result[4:6], (400, 240))
        for i in (0, 6):
            self.assertTrue(result[i].startswith('新前置\n{') and result[i].endswith('}\n新后置'))
        blank = json.loads(layout(1))
        blank['summary']['caption'] = ''
        outputs = execute(canvas, json.dumps(blank), 'previous caption')['result']
        for i in (0, 6):
            self.assertEqual(json.loads(outputs[i])['summary']['caption'], '')
        self.assertEqual(execute(canvas, 'A new description')['result'][0], 'A new description')
        for invalid in ('', '  ', '{"items": [', '{"items":[{"bbox":[]}]}'):
            msg = execute(canvas, invalid)
            self.assertNotIn('layout_sync', msg['ui'])
            self.assertIn('手改', msg['result'][0])


if __name__ == '__main__':
    unittest.main()
