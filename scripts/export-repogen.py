"""Export the RePoGen pose model to ONNX for the experimental `vitpose-repogen` engine.

RePoGen (github.com/MiraPurkrabek/RePoGen, GPL-3.0) is ViTPose-small with the classic decoder, trained on COCO plus synthetic
people in rare poses and camera views. Its authors release PyTorch weights only (Google Drive, link in their README). This script
rebuilds the network in plain PyTorch (no mmcv or mmpose needed), loads the weights strictly, exports it and checks that ONNX
Runtime gives the same heatmaps as PyTorch.

Input `pixel_values` [N, 3, 256, 192] (RGB, ImageNet mean and std), output `heatmaps` [N, 17, 64, 48]: the same as
vitpose_base_simple.onnx, so the app reads both the same way.

    pip install torch onnx onnxruntime gdown --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple
    gdown 1AZ4OwqggPlwZhza7PYukrUeoK0cWwEiD -O /tmp/VitPose-s_RePoGen.pth
    python3 scripts/export-repogen.py /tmp/VitPose-s_RePoGen.pth public/models/vitpose_small_repogen.onnx
"""

import sys

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

# ViTPose-S: 12 blocks of width 384 with 12 heads, 16 x 16 patches of a 256 x 192 crop (16 x 12 patches).
DIM, DEPTH, HEADS = 384, 12, 12


class Attention(nn.Module):
    def __init__(self):
        super().__init__()
        self.qkv = nn.Linear(DIM, 3 * DIM)
        self.proj = nn.Linear(DIM, DIM)

    def forward(self, x):
        b, n, c = x.shape
        q, k, v = self.qkv(x).reshape(b, n, 3, HEADS, c // HEADS).permute(2, 0, 3, 1, 4)
        attn = ((q @ k.transpose(-2, -1)) * (c // HEADS) ** -0.5).softmax(-1)
        return self.proj((attn @ v).transpose(1, 2).reshape(b, n, c))


class Mlp(nn.Module):
    def __init__(self):
        super().__init__()
        self.fc1 = nn.Linear(DIM, 4 * DIM)
        self.fc2 = nn.Linear(4 * DIM, DIM)

    def forward(self, x):
        return self.fc2(F.gelu(self.fc1(x)))


class Block(nn.Module):
    def __init__(self):
        super().__init__()
        self.norm1 = nn.LayerNorm(DIM, eps=1e-6)
        self.attn = Attention()
        self.norm2 = nn.LayerNorm(DIM, eps=1e-6)
        self.mlp = Mlp()

    def forward(self, x):
        x = x + self.attn(self.norm1(x))
        return x + self.mlp(self.norm2(x))


class PatchEmbed(nn.Module):
    def __init__(self):
        super().__init__()
        # ViTPose pads by 4 + 2 * (ratio // 2 - 1) with ratio 1.
        self.proj = nn.Conv2d(3, DIM, 16, 16, padding=2)


class Backbone(nn.Module):
    def __init__(self):
        super().__init__()
        self.patch_embed = PatchEmbed()
        self.pos_embed = nn.Parameter(torch.zeros(1, 16 * 12 + 1, DIM))
        self.blocks = nn.ModuleList(Block() for _ in range(DEPTH))
        self.last_norm = nn.LayerNorm(DIM, eps=1e-6)

    def forward(self, x):
        x = self.patch_embed.proj(x)
        b, c, hp, wp = x.shape
        # ViTPose adds the class token's position to every patch instead of keeping a class token.
        x = x.flatten(2).transpose(1, 2) + self.pos_embed[:, 1:] + self.pos_embed[:, :1]
        for block in self.blocks:
            x = block(x)
        return self.last_norm(x).permute(0, 2, 1).reshape(b, c, hp, wp)


class Head(nn.Module):
    """The classic decoder: two 4 x 4 transposed convolutions (each doubles the size), then one 1 x 1 convolution per keypoint."""

    def __init__(self):
        super().__init__()
        self.deconv_layers = nn.Sequential(
            nn.ConvTranspose2d(DIM, 256, 4, 2, 1, bias=False),
            nn.BatchNorm2d(256),
            nn.ReLU(),
            nn.ConvTranspose2d(256, 256, 4, 2, 1, bias=False),
            nn.BatchNorm2d(256),
            nn.ReLU(),
        )
        self.final_layer = nn.Conv2d(256, 17, 1)

    def forward(self, x):
        return self.final_layer(self.deconv_layers(x))


class ViTPoseSmall(nn.Module):
    def __init__(self):
        super().__init__()
        self.backbone = Backbone()
        self.keypoint_head = Head()

    def forward(self, x):
        return self.keypoint_head(self.backbone(x))


def load_state_dict(path):
    """The checkpoint (mmcv format) also holds numpy scalars in its metadata: allow those and nothing else, so no code runs."""
    allowed = [
        (np._core.multiarray.scalar, "numpy.core.multiarray.scalar"),
        np.dtype,
        np.dtypes.Float64DType,
        np.dtypes.Int64DType,
        np.dtypes.Float32DType,
    ]
    with torch.serialization.safe_globals(allowed):
        checkpoint = torch.load(path, map_location="cpu", weights_only=True)
    return checkpoint.get("state_dict", checkpoint)


def main(weights, out):
    import onnxruntime as ort

    model = ViTPoseSmall().eval()
    model.load_state_dict(load_state_dict(weights), strict=True)
    x = torch.randn(2, 3, 256, 192)
    with torch.no_grad():
        expected = model(x).numpy()
    torch.onnx.export(
        model,
        x[:1],
        out,
        input_names=["pixel_values"],
        output_names=["heatmaps"],
        dynamic_axes={"pixel_values": {0: "batch"}, "heatmaps": {0: "batch"}},
        opset_version=17,
        dynamo=False,
    )
    got = ort.InferenceSession(out).run(None, {"pixel_values": x.numpy()})[0]
    diff = float(np.abs(got - expected).max())
    print(f"{out}: heatmaps {got.shape}, largest difference from PyTorch {diff:.1e}")
    if diff > 1e-4:
        sys.exit("ONNX Runtime does not give the same heatmaps as PyTorch")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
