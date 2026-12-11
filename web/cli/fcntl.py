"""A stand-in for the fcntl module, which Pyodide does not have.

AWS CLI v2 imports fcntl to lock a cache file (awscli/customizations/agenttoolkit/
filelock.py), for example under `aws configure`. The CLI is the only process in the
browser tab, so the lock has nothing to wait for and flock does nothing.

There is no ioctl here on purpose: awscli/table.py then falls back to its default
terminal width.

pack-cli.mjs copies this file into the CLI bundle next to awscli.
"""
LOCK_SH = 1
LOCK_EX = 2
LOCK_NB = 4
LOCK_UN = 8


def flock(fd, operation):
    return None
