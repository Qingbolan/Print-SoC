"""Publish the verified desktop in the user's Applications folder on macOS."""
from __future__ import annotations

import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import tempfile
import warnings

BUNDLE = 'Print_at_SoC.app'
APP_ID = 'tech.silan.PrintAtSoC'
OWNER = 'tech.silan.PrintAtSoC.managed'
REGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'


def executable(bundle: Path) -> Path:
    contents = bundle / 'Contents'
    info = contents / 'Info.plist'
    if any(p.is_symlink() for p in (bundle, contents, info, contents / 'MacOS')):
        raise RuntimeError('Unexpected symlink in the macOS app bundle')
    with info.open('rb') as stream:
        metadata = plistlib.load(stream)
    name = metadata.get('CFBundleExecutable', '')
    if (metadata.get('CFBundleIdentifier') != APP_ID or name not in ('print_at_soc', 'Print_at_SoC')
            or metadata.get('CFBundlePackageType') != 'APPL'
            or 'MacOSX' not in metadata.get('CFBundleSupportedPlatforms', ['MacOSX'])):
        raise RuntimeError('Expected the Print@SoC macOS desktop bundle')
    binary = contents / 'MacOS' / name
    if binary.is_symlink() or not binary.is_file() or not os.access(binary, os.X_OK):
        raise RuntimeError('Missing macOS desktop executable')
    return binary


class MacApplication:
    """The installer owns only the copy it marked. Refuse unrelated bundles."""
    def __init__(self, root: Path):
        self.source = root / 'bin' / BUNDLE
        self.app = root.parent / 'Applications' / 'Print@SoC.app'
        self.owner = str(root.absolute())

    def owned(self):
        if self.app.parent.is_symlink() or self.app.is_symlink() or not self.app.is_dir():
            return False
        try:
            result = subprocess.run(['/usr/bin/xattr', '-p', OWNER, str(self.app)],
                                    capture_output=True, timeout=5)
            return result.returncode == 0 and result.stdout.rstrip(b'\n') == os.fsencode(self.owner)
        except (OSError, subprocess.SubprocessError):
            return False

    def current(self):
        try:
            return self.owned() and os.path.samefile(executable(self.source), executable(self.app))
        except (OSError, RuntimeError, ValueError):
            return False

    def publish(self):
        if self.app.parent.is_symlink() or self.app.is_symlink() or (self.app.exists() and not self.owned()):
            raise RuntimeError(f'Refusing to replace an unmanaged app or link at {self.app}')
        executable(self.source)
        if self.current():
            return self.app
        self.app.parent.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='.print-soc-', dir=self.app.parent) as temp:
            stage = Path(temp) / self.app.name
            # Both locations are in the same home. Link immutable files to
            # avoid a second executable drifting from the managed release.
            shutil.copytree(self.source, stage, symlinks=True, copy_function=os.link)
            subprocess.run(['/usr/bin/xattr', '-w', OWNER, self.owner, str(stage)],
                           check=True, capture_output=True, timeout=5)
            old = Path(temp) / 'previous'
            if self.app.exists():
                if not self.owned():
                    raise RuntimeError('Application ownership changed')
                self.app.rename(old)
            try:
                stage.rename(self.app)
            except BaseException:
                if old.exists():
                    old.rename(self.app)
                raise
        subprocess.run([REGISTER, '-f', str(self.app)], check=True, capture_output=True, timeout=10)
        return self.app

    def register(self):
        # A Finder conflict must not invalidate an already committed desktop.
        try:
            return self.publish()
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
            warnings.warn(f'Could not register Print@SoC in Applications: {error}')
            return self.source
