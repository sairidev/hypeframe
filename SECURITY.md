# Security policy

The engine runs on people's own machines and talks to a public gateway, so security reports get priority.

## Reporting

Please **do not open a public issue** for a vulnerability. Use GitHub's private
[security advisory form](https://github.com/sairidev/hypeframe/security/advisories/new) instead. Include what you found,
how to reproduce it and the version (`hypeframe --version`). You will get an answer within a few days.

## Supported versions

Only the latest published version gets fixes. Engines that are too old are marked **Needs update** on HypeFrame Web,
and the gateway can refuse old protocol versions.

## In scope

- The local render service (`127.0.0.1`): ticket checks, CORS, ZIP handling, path traversal, the render Chrome reaching
  the network.
- The gateway connection: accepting command kinds other than `status` and `kunci`, token leaks in output, logs or
  reports.
- Pairing: approving a device without the user's consent, link or terminal injection from a hostile gateway.
- Autostart entries and file permissions in `~/.hypeframe`.

## Out of scope

- Attacks that need control of the user's account or machine already.
- The HypeFrame render page and HypeFrame Web itself (report those to the HypeFrame team through the same form; they
  are not in this repository).
- Denial of service against your own local engine.
