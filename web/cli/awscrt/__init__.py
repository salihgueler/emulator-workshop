"""A stand-in for awscrt, the AWS Common Runtime, for AWS CLI v2 under Pyodide.

The real awscrt is a C extension with no Pyodide build. AWS CLI v2 imports it at
start-up, but the workshop paths need only a few parts of it: logging (a no-op
here), CRC checksums (checksums.py) and the S3 helpers that pick the transfer
client (s3.py). Everything else raises NotImplementedError when called, so a
command that needs the real runtime (aws login, SigV4a, CloudFront signing,
EC2 Instance Connect) fails with a clear message.

pack-cli.mjs copies this folder into the CLI bundle next to awscli.
"""
__version__ = "0.38.1+workshop-shim"


class _Unsupported:
    def __init__(self, name):
        self._name = name

    def __call__(self, *args, **kwargs):
        raise NotImplementedError(f"awscrt.{self._name} is not available in the browser build")

    def __getattr__(self, attr):
        return _Unsupported(f"{self._name}.{attr}")


def _missing(module_name):
    def __getattr__(attr):
        return _Unsupported(f"{module_name}.{attr}")
    return __getattr__
