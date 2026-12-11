"""Build the Cython monotonic alignment: `python setup.py build_ext --inplace` in this folder.

Copied from https://github.com/ylacombe/finetune-hf-vits (monotonic_align/setup.py, MIT licence). Changed: `setup` comes
from setuptools (`distutils` is gone in Python 3.12).
"""

import numpy
from Cython.Build import cythonize
from setuptools import setup

setup(name="monotonic_align", ext_modules=cythonize("core.pyx"), include_dirs=[numpy.get_include()])
