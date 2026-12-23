# Security

Please report vulnerabilities in private, through [Report a vulnerability](https://github.com/marden-melo/daylater/security/advisories/new), and not in a public issue.

Fixes go into the latest version.

daylater is a development tool. It opens no port and sends nothing over the network. While an app runs, it keeps a file in the temporary folder of the system with the command, its folder and the date, readable only by your user. Avoid passwords in the arguments of the command.
