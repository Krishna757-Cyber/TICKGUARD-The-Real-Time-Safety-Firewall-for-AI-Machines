# QNX 8.0 setup (Windows 11 + WSL2, or any Ubuntu 22.04/24.04 host)

Everything below that is marked ✅ was cross-checked against the official QNX Everywhere "Getting started" page for the
QNX Software Test Image (QSTI) for QEMU. Items marked ⚠️ are from general practice or the earlier blueprint — check them against
the official docs if they do not work.

## 1. WSL2 + Ubuntu 24.04  ⚠️
```powershell
wsl --install -d Ubuntu-24.04
wsl --update
wsl -l -v          # Ubuntu-24.04 must show VERSION 2
```
Inside Ubuntu: `sudo apt update && sudo apt upgrade -y`, then
`sudo apt install -y build-essential git curl wget unzip zip python3 netcat-openbsd openssh-client qemu-system qemu-utils default-jre libswt-gtk-4-java`.
Install Node.js 20+ for the bridge/dashboard (e.g. via `nvm`).

**QEMU speed:** run `ls -l /dev/kvm`. If it exists, QEMU uses KVM (fast). If not, QEMU falls back to software emulation (works,
slower). Give WSL enough memory in `%UserProfile%\.wslconfig` (`[wsl2]` → `memory=8GB`, `processors=6`) and `wsl --shutdown` afterwards.
You can also start the VM with fewer CPUs/RAM (see `mkqnximage --help`).

## 2. QNX Software Center + SDP 8.0  ✅/⚠️
1. Create a myQNX account, request the free **QNX Everywhere** non-commercial licence for SDP 8.0 and accept it.
2. Download the **Linux host** installer of QNX Software Center, copy it into WSL (`cp /mnt/c/Users/<you>/Downloads/qnx-setup-*-linux.run ~/`),
   `chmod +x` and run it, then start `~/qnx/qnxsoftwarecenter/qnxsoftwarecenter`.
3. Install the **QNX Software Development Platform 8.0** (baseline `com.qnx.qnx800`, default location `~/qnx800`).
4. ✅ Install the package **`com.qnx.qnx800.quickstart.qemu`** (the QNX QEMU Quick Start Target Image). If you cannot see it,
   untick *Show Only Latest Version*.

## 3. Check the compiler  ⚠️
```bash
source ~/qnx800/qnxsdp-env.sh
which qcc
qcc -V                      # lists the installed variants; we use gcc_ntox86_64 (QEMU x86_64) or gcc_ntoaarch64le
```

## 4. Boot QNX in QEMU  ✅
```bash
cd ~/qnx800/images/qemu
./unpack_qemu_image.sh      # unpacks the qnx_sdp8.0_qemu_quickstart_*.tar.gz.* parts -> ~/qnx800/images/qemu/qemu
cd qemu
source ~/qnx800/qnxsdp-env.sh
mkqnximage --run            # default: 8 CPUs, 4 GB RAM, 720p. This terminal becomes the serial console.
```
Second terminal (same directory, SDP environment sourced): `mkqnximage --getip` prints the VM's IP.
Stop with `mkqnximage --stop` or `Ctrl+A` then `x` in the serial console. The official page recommends QEMU 10 for best results.

## 5. Build, deploy, run TICKGUARD  ⚠️ (first run on your machine)
```bash
cd ~/tickguard/runtime/qnx
source ~/qnx800/qnxsdp-env.sh
make                                    # → ./tickguard  (file tickguard  should say: ELF … x86-64 … QNX)
make deploy TARGET_IP=$(cd ~/qnx800/images/qemu/qemu && mkqnximage --getip)
ssh root@<ip> /tmp/tickguard
```
If `scp`/`ssh` ask for a credential you do not have, use the serial console / QNX desktop terminal that `mkqnximage --run` opened, or
rebuild the image with your SSH key (`mkqnximage --ssh-ident=<pubkey>` — see `mkqnximage --help`). Check what your image supports.

## 6. Proof for the demo video (on the target, in the QNX terminal)
```
uname -a                     # shows QNX
pidin -p tickguard           # processes + priorities (governor 60 … planner 20)
hogs                         # who uses the CPU, live
ls /dev/name/local           # tickguard.governor / tickguard.actuator registered with the QNX name service
```
