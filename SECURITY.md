# Security policy

## Home LAN only

Camilla Studio is meant to run on your own computer and, if you want, to be reached from other
devices on your home network. **Never expose it to the Internet**: no port forwarding on your
router, no reverse proxy or tunnel that makes it reachable from outside.

## Threat model in short

Anyone who can reach Studio (and enters the PIN, if you set one) can control CamillaDSP: change
volume, filters and routing, switch devices, start and stop the engine, and read and write the
config files Studio manages. Treat access to Studio like access to your audio system and its
config folder.

What Studio does to limit that:

- **Local by default.** Studio listens on `127.0.0.1`, so only the PC it runs on can open it.
- **System > Remote access** has three modes: "This PC only" (default), "All devices on the
  network", and "Allowed IP addresses only" (single IPs or IPv4 networks such as
  `192.168.1.0/24`). Connections from addresses that are not allowed are refused.
- **Optional PIN** (4-12 digits) for remote devices. The PC running Studio never asks for it.
  The PIN is stored hashed (scrypt), wrong attempts are rate-limited (5 per minute per address),
  and changing the PIN logs out every remote device.
- Remote access settings can only be changed from the PC itself, never from a remote device.
- Requests are checked against the `Host` and `Origin` headers to block DNS rebinding and
  cross-site requests from other web pages.

Studio does not use HTTPS: traffic on your LAN, PIN included, travels in clear text. That is
fine on a home network you trust, and one more reason not to put Studio on the Internet.

## Supported versions

Only the latest release gets security fixes. If you are on an older version, please update
first and check whether the problem is still there.

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report it privately through GitHub instead: go to the repository's **Security** tab and click
**Report a vulnerability**. Include what you found, how to reproduce it, and which version and
OS you used.

This is a hobby project maintained in my spare time, so I can't promise a fixed response time,
but I take security reports seriously and will get back to you as soon as I can. Once a fix is
released I'm happy to credit you, unless you prefer to stay anonymous.
