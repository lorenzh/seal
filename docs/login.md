# Login and access from outside

One owner uses the server, with a password or passkeys. Agents have tokens. Nothing else gets in: only the
files of the web interface are public, and they hold no data.

## Who can do what

| | Signs in with | May |
| --- | --- | --- |
| Owner | Password, plus a code when the authenticator app is on. Or a passkey alone | Everything |
| Agent | `Authorization: Bearer <token>` | Everything except changing the login |
| Link from an agent tool | `?key=` in the address | One kind of request to one path, for an hour |

- A passkey counts as two factors, because the device always checks a fingerprint, face or PIN.
- Changing the login asks for the password again, so an open browser is not enough.
- A browser stays signed in until it was not used for 30 days.
- `curl` commands of agents use links, because an agent does not know its own token. Links stop working when
  the server restarts.

## Against guessing

- Passwords have at least 12 characters and are checked one after the other. A wrong one costs a second, and
  more than five waiting attempts are refused.
- After five wrong codes in a row, codes are refused for 30 seconds, then longer each time, up to an hour.
  Passkeys still work meanwhile.
- A code works once. So does each of the eight recovery codes.

A stranger can slow down the password login by trying all the time, but not passkeys, open browsers and
agents. Limit requests in the proxy when that happens.

## Behind a proxy

The proxy adds HTTPS. Passkeys need that, and they belong to the host name they were made on. List the
public address first and the one at home after it in `.env`:

```bash
SLICER_BIND=0.0.0.0
SLICER_URL=https://slicer.example.org,http://192.0.2.10:8765
```

The proxy has to pass on the `Host` header, allow large uploads, and wait 60 seconds for an answer. For
nginx:

```nginx
location / {
  proxy_pass http://192.0.2.10:8765;
  proxy_set_header Host $host;
  proxy_read_timeout 90s;
  client_max_body_size 512m;
}
```

Caddy needs only `reverse_proxy 192.0.2.10:8765`. An answer "Invalid Host" means that the header or
`SLICER_URL` does not fit.

At home over plain HTTP the password travels unprotected through your own network. Use the public address
there too when that matters.

## Tokens and a lost password

```bash
docker compose exec slicer-server bun src/access-cli.ts token list
docker compose exec slicer-server bun src/access-cli.ts token remove claude
docker compose exec slicer-server bun src/access-cli.ts reset
docker compose restart slicer-server
```

`reset` forgets the password, the second factor, the passkeys and every open browser. Tokens stay. After the
restart the log shows a new setup code.
