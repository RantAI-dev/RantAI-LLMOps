"""speech_schema.py here is a copy of whisper-asr-train's (a trainer folder is cloned alone): keep them identical."""

import os

HERE = os.path.dirname(os.path.abspath(__file__))
SIBLING = os.path.join(HERE, "..", "whisper-asr-train")


def test_speech_schema_is_the_same_as_the_whisper_trainers():
    if not os.path.isdir(SIBLING):  # the folder was cloned alone
        return
    for name in ("speech_schema.py", os.path.join("fixtures", "speech_cases.jsonl")):
        with open(os.path.join(HERE, name), "rb") as a, open(os.path.join(SIBLING, name), "rb") as b:
            assert a.read() == b.read(), f"{name} differs from whisper-asr-train/{name}"
