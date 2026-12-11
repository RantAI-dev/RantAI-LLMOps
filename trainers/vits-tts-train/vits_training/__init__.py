"""The VITS training model (generator + discriminator + training forward), copied from ylacombe/finetune-hf-vits.
See modeling_vits_training.py and ../train.py for the origin, licence and the list of changes."""

from .configuration_vits import VitsConfig
from .feature_extraction_vits import VitsFeatureExtractor
from .modeling_vits_training import VitsDiscriminator, VitsModelForPreTraining, slice_segments

__all__ = ["VitsConfig", "VitsDiscriminator", "VitsFeatureExtractor", "VitsModelForPreTraining", "slice_segments"]
