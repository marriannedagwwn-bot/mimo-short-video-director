"""Unit tests for A100 and L4 GPU support in serve.py and tunnel.py."""
from pathlib import Path
from types import SimpleNamespace
import unittest

import serve
import tunnel


class ServeGpuSupportTests(unittest.TestCase):
    def test_detects_a100_40gb_and_80gb(self):
        a100_40 = serve.detect_gpu_profile(["NVIDIA A100-SXM4-40GB, 40960"])
        self.assertEqual(a100_40["kind"], "A100")
        self.assertEqual(a100_40["capability"], (8, 0))
        self.assertEqual(a100_40["reserve_vram"], "3")
        self.assertTrue(a100_40["lowvram"])
        self.assertFalse(a100_40["cache_none"])

        a100_80 = serve.detect_gpu_profile(["NVIDIA A100-SXM4-80GB, 81920"])
        self.assertEqual(a100_80["kind"], "A100")
        self.assertEqual(a100_80["capability"], (8, 0))
        self.assertEqual(a100_80["reserve_vram"], "3")
        self.assertFalse(a100_80["lowvram"])
        self.assertFalse(a100_80["cache_none"])

    def test_detects_l4_24gb(self):
        for line in ("NVIDIA L4, 23034", "L4, 23034"):
            profile = serve.detect_gpu_profile([line])
            self.assertEqual(profile["kind"], "L4")
            self.assertEqual(profile["capability"], (8, 9))
            self.assertEqual(profile["reserve_vram"], "2")
            self.assertTrue(profile["lowvram"])
            self.assertTrue(profile["cache_none"])

    def test_rejects_unsupported_or_multi_gpu(self):
        for bad in (
            ["Tesla T4, 15360"],
            ["NVIDIA L40, 46068"],
            ["NVIDIA A100-SXM4-40GB, 40960", "NVIDIA A100-SXM4-40GB, 40960"],
            ["NVIDIA A100, 20000"],
            ["NVIDIA L4, 16000"],
            [],
        ):
            with self.assertRaises(RuntimeError):
                serve.detect_gpu_profile(bad)

    def test_builds_comfy_args_and_probe_per_gpu(self):
        app = Path("/content/comfy-046-cu130-r1")

        l4 = serve.detect_gpu_profile(["NVIDIA L4, 23034"])
        l4_args = serve.build_comfy_args(app, l4)
        self.assertIn("--cache-none", l4_args)
        self.assertIn("--lowvram", l4_args)
        self.assertEqual(l4_args[l4_args.index("--reserve-vram") + 1], "2")
        self.assertEqual(l4_args[l4_args.index("--output-directory") + 1], "/content/comfy-046-cu130-r1/output")
        self.assertIn("(8, 9)", serve.build_cuda_probe(l4))

        a100_40 = serve.detect_gpu_profile(["NVIDIA A100-SXM4-40GB, 40960"])
        a100_40_args = serve.build_comfy_args(app, a100_40)
        self.assertNotIn("--cache-none", a100_40_args)
        self.assertIn("--lowvram", a100_40_args)
        self.assertEqual(a100_40_args[a100_40_args.index("--reserve-vram") + 1], "3")
        self.assertIn("(8, 0)", serve.build_cuda_probe(a100_40))

        a100_80 = serve.detect_gpu_profile(["NVIDIA A100-SXM4-80GB, 81920"])
        a100_80_args = serve.build_comfy_args(app, a100_80)
        self.assertNotIn("--cache-none", a100_80_args)
        self.assertNotIn("--lowvram", a100_80_args)
        self.assertEqual(a100_80_args[a100_80_args.index("--reserve-vram") + 1], "3")


class TunnelGpuSupportTests(unittest.TestCase):
    def test_accepts_a100_and_l4(self):
        for value in ("A100", "L4"):
            remote = SimpleNamespace(accelerator=SimpleNamespace(value=value))
            self.assertEqual(tunnel.require_supported_assignment(remote), value)

    def test_rejects_missing_or_unsupported_accelerators(self):
        for remote in (
            None,
            SimpleNamespace(accelerator=SimpleNamespace(value="T4")),
            SimpleNamespace(accelerator=SimpleNamespace(value="NONE")),
            SimpleNamespace(accelerator=None),
        ):
            with self.assertRaises(ValueError):
                tunnel.require_supported_assignment(remote)


if __name__ == "__main__":
    unittest.main()
