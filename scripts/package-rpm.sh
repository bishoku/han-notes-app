#!/usr/bin/env bash
# Package the same desktop files as DEB with native RPM dependency detection.
set -euo pipefail
deb=$(realpath "$1")
version=$(dpkg-deb -f "$deb" Version)
name=$(dpkg-deb -f "$deb" Package)
out=$(realpath "$2")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
dpkg-deb -x "$deb" root
mkdir -p BUILD BUILDROOT RPMS SOURCES SPECS SRPMS
cat > han.spec <<SPEC
%global debug_package %{nil}
%global __os_install_post %{nil}
%global _binary_payload w3.zstdio
Name: $name
Version: $version
Release: 1
Summary: H.A.N. local-first Markdown notebook
License: MIT
URL: https://github.com/bishoku/han-notes-app

%description
Hierarchical Adaptive Notebook

%install
mkdir -p "%{buildroot}"
cp -a "%{_topdir}/root/usr" "%{buildroot}/"

%files
%defattr(-,root,root,-)
/usr/bin/HAN
/usr/share/applications/*.desktop
/usr/share/icons/hicolor/*/apps/*.png
SPEC
rpmbuild --define "_topdir $tmp" -bb han.spec
rpm -K RPMS/x86_64/*.rpm
rpm -qpl RPMS/x86_64/*.rpm | grep -Fx /usr/bin/HAN
cp RPMS/x86_64/*.rpm "$out/HAN-$version-1.x86_64.rpm"
