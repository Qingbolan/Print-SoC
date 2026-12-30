import os
import plistlib
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from print_at_soc import mac_application as mac
from print_at_soc.update_service import UpdateService
from print_at_soc.uninstall_service import UninstallService


@pytest.fixture
def desktop(tmp_path, monkeypatch):
    root = tmp_path / '.PrintAtSoC'
    desktop = mac.MacApplication(root)
    metadata = {'CFBundleExecutable': 'print_at_soc', 'CFBundleIdentifier': mac.APP_ID,
                'CFBundlePackageType': 'APPL', 'CFBundleSupportedPlatforms': ['MacOSX']}
    contents = desktop.source / 'Contents'
    (contents / 'MacOS').mkdir(parents=True)
    (contents / 'Info.plist').write_bytes(plistlib.dumps(metadata))
    binary = contents / 'MacOS' / 'print_at_soc'
    binary.write_bytes(b'\xcf\xfa\xed\xfedesktop')
    binary.chmod(0o755)
    attributes = {}
    desktop.registration = Mock()

    def run(args, **kwargs):
        if args[0] == mac.REGISTER:
            desktop.registration(*args)
        elif args[0] == '/usr/bin/xattr':
            inode = os.stat(args[-1]).st_ino
            if args[1] == '-w':
                attributes[inode] = os.fsencode(args[3])
            return SimpleNamespace(stdout=attributes.get(inode, b''), returncode=0)
        else:
            raise AssertionError(args)
    monkeypatch.setattr(mac.subprocess, 'run', run)
    return desktop


def test_register_refresh_and_remove_only_our_app(desktop, monkeypatch):
    root = desktop.source.parents[1]
    updater = UpdateService(root, platform_key='darwin_arm64')
    updater.recover()
    assert desktop.current()
    assert desktop.app.name == 'Print@SoC.app'
    desktop.registration.assert_called_once_with(mac.REGISTER, '-f', str(desktop.app))
    updater.recover()
    assert desktop.registration.call_count == 1
    source = mac.executable(desktop.source)
    source.rename(source.with_suffix('.previous'))
    source.write_bytes(b'new release')
    source.chmod(0o755)
    assert not desktop.current()
    updater.recover()
    assert mac.executable(desktop.app).read_bytes() == b'new release'
    assert desktop.registration.call_count == 2
    service = UninstallService(root)
    service.system = 'Darwin'
    service.home = root.parent
    monkeypatch.setattr(service, '_cups_inventory', lambda purge: [])
    monkeypatch.setattr(service, '_assert_idle', Mock())
    assert any(item.path == desktop.app for item in service.plan(False))
    service.execute(False)
    assert not desktop.app.exists()


def test_reject_simulator_and_unmanaged_app(desktop):
    contents = desktop.source / 'Contents'
    info = contents / 'Info.plist'
    metadata = plistlib.loads(info.read_bytes())
    metadata['CFBundleSupportedPlatforms'] = ['iPhoneSimulator']
    info.write_bytes(plistlib.dumps(metadata))
    with pytest.raises(RuntimeError, match='macOS desktop'):
        desktop.publish()
    desktop.app.mkdir(parents=True)
    with pytest.raises(RuntimeError, match='unmanaged'):
        desktop.publish()
    assert not desktop.owned()
    desktop.registration.assert_not_called()


def test_refuse_applications_symlink(desktop):
    desktop.app.parent.symlink_to(desktop.source, target_is_directory=True)
    with pytest.raises(RuntimeError, match='unmanaged'):
        desktop.publish()
    assert not desktop.owned()
