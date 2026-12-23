"""Shared image preprocessing for training and serving."""
import numpy as np
from PIL import ImageOps


def rgb_image(image):
    return ImageOps.exif_transpose(image).convert("RGB")


def thumbnail_features(rgb):
    thumbnail = ImageOps.pad(rgb, (24, 24), color="white")
    return np.asarray(thumbnail, dtype=np.float32).reshape(-1) / 255
