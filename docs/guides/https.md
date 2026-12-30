# Use Seal away from home

For this you need a domain and a proxy that adds HTTPS, like Caddy or nginx. HTTPS also turns on passkeys, notifications and the sign-in
of agents from other computers.

## Tell Seal its address

Put the public address first in `.env`, and the one at home after it:

```bash
SEAL_BIND=0.0.0.0
SEAL_URL=https://seal.example.org,http://192.0.2.10:8765
```

Start Seal again, with `docker compose up -d` or `bun start`.

## Set up the proxy

With Caddy:

```text
seal.example.org {
  reverse_proxy 192.0.2.10:8765
}
```

With nginx, inside the `server` block of your domain:

```nginx
location / {
  proxy_pass http://192.0.2.10:8765;
  proxy_set_header Host $host;
  proxy_read_timeout 90s;
  client_max_body_size 512m;
}
```

The proxy has to pass on all paths. If you see "Invalid Host", compare `SEAL_URL` with the address in your browser.

## Protect your login

Open Settings, then Account:

1. Add a passkey. You then sign in with your fingerprint, face or PIN. It only works on the address where you made it.
2. Set up an authenticator app, so the password alone isn't enough.
3. Save the recovery codes. Seal shows them once.

<p>
<img src="../../site/shots/guides/account-desktop.webp" alt="The Account page with the password, passkeys and the authenticator app" width="640">
<img src="../../site/shots/guides/account-phone.webp" alt="The Account page on a phone" width="195">
</p>

You also confirm the prints of your agents with the passkey or the code.

[How the login works](../login.md)
