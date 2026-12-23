"""Optional academic inference from the frozen, locally trained CNN."""
import math


class ExperimentalCnn:
    version = "wheatvision-cnn-v1"

    def __init__(self, path):
        import torch
        from torch import nn

        self.torch = torch
        self.net = nn.Sequential(
            nn.Conv2d(3, 16, 3, padding=1), nn.BatchNorm2d(16), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(16, 32, 3, padding=1), nn.BatchNorm2d(32), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(32, 48, 3, padding=1), nn.BatchNorm2d(48), nn.ReLU(),
            nn.AdaptiveAvgPool2d(2), nn.Flatten(), nn.Linear(192, 2),
        )
        artifact = torch.load(path, map_location="cpu", weights_only=True)
        if (artifact["model_version"], artifact["preprocessing"], artifact["class_order"]) != (
            self.version, "rgb-pad24-v1", ["healthy", "damage"]
        ):
            raise ValueError("Incompatible experimental checkpoint")
        self.net.load_state_dict(artifact["weights"], strict=True)
        self.net.eval()

    def damage_score(self, features):
        with self.torch.inference_mode():
            pixels = self.torch.from_numpy(features.reshape(24, 24, 3)).permute(2, 0, 1).unsqueeze(0)
            score = self.net(pixels).softmax(dim=1)[0, 1].item()
        if not math.isfinite(score):
            raise ValueError("Non-finite CNN score")
        return score
